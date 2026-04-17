const express = require('express');
const path = require('path');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const csrf = require('csurf');
const { validate, schemas } = require('../middleware/validators');
const { globalSensitiveRateLimit } = require('../middleware/rateLimit');
// Client Prisma (accès base MongoDB)
const prisma = require('../db/client');
const { auditEvent } = require('../utils/audit');
const { logger } = require('../utils/logger');
const { sendVerificationEmail, sendPasswordResetEmail } = require('../utils/mailer');

const router = express.Router();
const csrfProtection = csrf();

// Mémoire locale des tentatives de login (clé: ip+username)
const loginAttempts = new Map();
// Fenêtre de temps pour le rate limit (15 minutes)
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
// Nombre max d'essais de login dans la fenêtre
const MAX_LOGIN_ATTEMPTS = 3;
const MAX_TRACKED_LOGIN_KEYS = 10000;
const EMAIL_VERIFICATION_TTL_MS = 15 * 60 * 1000;
const RESET_PASSWORD_TTL_MS = 15 * 60 * 1000;
const inscriptionViewPath = path.join(__dirname, '..', '..', 'views', 'inscription.html');
const forgotPasswordViewPath = path.join(__dirname, '..', '..', 'views', 'forgot-password.html');
const resetPasswordViewPath = path.join(__dirname, '..', '..', 'views', 'reset-password.html');
const resendVerificationViewPath = path.join(__dirname, '..', '..', 'views', 'resend-verification.html');

function getEmailBaseUrl(req) {
    const configuredBaseUrl = String(process.env.APP_BASE_URL || '').trim();
    if (configuredBaseUrl && !/localhost/i.test(configuredBaseUrl)) {
        return configuredBaseUrl;
    }

    const isProduction = String(process.env.NODE_ENV || '').toLowerCase() === 'production';
    if (req && isProduction) {
        const protocol = String(req.get('x-forwarded-proto') || req.protocol || 'https').split(',')[0].trim();
        const host = String(req.get('x-forwarded-host') || req.get('host') || '').split(',')[0].trim();
        if (host) {
            return `${protocol || 'https'}://${host}`;
        }
    }

    return configuredBaseUrl || 'http://localhost:3000';
}

function buildVerificationUrl(req, token) {
    const baseUrl = getEmailBaseUrl(req);
    return `${baseUrl}/auth/verify-email?token=${encodeURIComponent(token)}`;
}

function generateEmailVerificationToken() {
    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    return { rawToken, tokenHash };
}

function generateSecureToken() {
    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    return { rawToken, tokenHash };
}

function buildResetPasswordUrl(req, token) {
    const baseUrl = getEmailBaseUrl(req);
    return `${baseUrl}/reset-password?token=${encodeURIComponent(token)}`;
}

function normalizeIdentity(value) {
    return String(value || '').trim();
}

function queueEmail(req, eventName, payloadBuilder, sender) {
    setImmediate(async() => {
        try {
            await sender();
            auditEvent(req, `${eventName}_queued`, payloadBuilder());
        } catch (error) {
            const message = String(error && error.message ? error.message : error);
            auditEvent(req, `${eventName}_queue_error`, {...payloadBuilder(), message });
            logger.warn('Background email send failed', { eventName, message });
        }
    });
}

function isPrismaClientOutdatedForResetFields(error) {
    const message = String(error && error.message ? error.message : error || '');
    return message.includes('Unknown argument `resetPasswordTokenHash`') ||
        message.includes('Unknown argument `resetPasswordTokenExpiresAt`') ||
        message.includes('Unknown argument `resetPasswordSentAt`');
}

// Construit une clé de limitation unique par IP et username
function getLoginAttemptKey(req, username) {
    const ip = req.ip || 'unknown';
    const normalizedUsername = String(username || 'unknown').trim().toLowerCase();
    return `${ip}:${normalizedUsername}`;
}

// Validation simple du format email
function isValidEmail(email) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

// Validation username: 3-30, lettres/chiffres/_/-
function isValidUsername(username) {
    return /^(?=.{3,30}$)[a-zA-Z0-9 _-]+$/.test(username);
}

// Validation mot de passe:
// au moins 12 chars + 1 minuscule + 1 majuscule + 1 chiffre + 1 symbole
function isValidPassword(password) {
    return /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z\d]).{12,}$/.test(password);
}

// Middleware anti-bruteforce sur /login
function authRateLimit(req, res, next) {
    if (loginAttempts.size >= MAX_TRACKED_LOGIN_KEYS) {
        cleanupExpiredLoginAttempts();
    }

    const key = getLoginAttemptKey(req, req.body && req.body.username);
    const now = Date.now();
    const current = loginAttempts.get(key);

    // Première tentative (ou fenêtre expirée): reset compteur
    if (!current || now - current.firstAttemptAt > LOGIN_WINDOW_MS) {
        loginAttempts.set(key, { count: 1, firstAttemptAt: now });
        return next();
    }

    // Trop d'essais: blocage temporaire
    if (current.count >= MAX_LOGIN_ATTEMPTS) {
        return res.status(429).json({ error: 'Too many login attempts, try again later' });
    }

    // Incrémente compteur et laisse passer
    current.count += 1;
    loginAttempts.set(key, current);
    return next();
}

function cleanupExpiredLoginAttempts() {
    const now = Date.now();
    for (const [key, state] of loginAttempts.entries()) {
        if (!state || now - state.firstAttemptAt > LOGIN_WINDOW_MS) {
            loginAttempts.delete(key);
        }
    }
}

const loginAttemptsCleanupTimer = setInterval(cleanupExpiredLoginAttempts, LOGIN_WINDOW_MS);
if (typeof loginAttemptsCleanupTimer.unref === 'function') {
    loginAttemptsCleanupTimer.unref();
}

router.get('/inscription', (req, res) => {
    return res.sendFile(inscriptionViewPath);
});

router.get('/signup', (req, res) => {
    return res.sendFile(inscriptionViewPath);
});

// Inscription d'un nouvel utilisateur
router.post('/signup', csrfProtection, validate({ body: schemas.signupBody }), async(req, res) => {
    try {
        // Nettoyage/normalisation des entrées
        const username = String(req.body.username || req.body.nom || '').trim().replace(/\s+/g, ' ');
        const email = String(req.body.email || '').trim().toLowerCase();
        const password = String(req.body.password || req.body.mdp || '');
        const { rawToken, tokenHash } = generateEmailVerificationToken();
        const tokenExpiresAt = new Date(Date.now() + EMAIL_VERIFICATION_TTL_MS);

        // Validation des formats (messages explicites)
        if (!isValidUsername(username)) {
            auditEvent(req, 'auth.signup_rejected', { reason: 'invalid_username', username });
            return res.status(400).json({ error: 'Invalid username: 3-30 chars, letters/digits/space/_/- only' });
        }
        if (!isValidEmail(email)) {
            auditEvent(req, 'auth.signup_rejected', { reason: 'invalid_email', username, email });
            return res.status(400).json({ error: 'Invalid email format' });
        }
        if (!isValidPassword(password)) {
            auditEvent(req, 'auth.signup_rejected', { reason: 'invalid_password_policy', username, email });
            return res.status(400).json({
                error: 'Invalid password: must contain uppercase, lowercase, number and symbol (min 12 chars)',
            });
        }

        // Vérifie qu'aucun utilisateur n'existe déjà avec même username ou email
        const existing = await prisma.user.findFirst({
            where: {
                OR: [{ username }, { email }],
            },
            select: { id: true },
        });

        // Conflit d'unicité
        if (existing) {
            auditEvent(req, 'auth.signup_rejected', { reason: 'duplicate_identity', username, email });
            return res.status(409).json({ error: 'Username or email already exists' });
        }

        // Hash du mot de passe (jamais stocker en clair)
        const passwordHash = await bcrypt.hash(password, 12);

        // Création utilisateur en base
        const user = await prisma.user.create({
            data: {
                username,
                email,
                password: passwordHash,
                isEmailVerified: false,
                emailVerificationTokenHash: tokenHash,
                emailVerificationTokenExpiresAt: tokenExpiresAt,
                emailVerificationSentAt: new Date(),
            },
            // Données de sortie limitées (pas de password)
            select: {
                id: true,
                username: true,
                email: true,
                isEmailVerified: true,
                role: true,
                createdAt: true,
            },
        });

        const verificationUrl = buildVerificationUrl(req, rawToken);
        queueEmail(
            req,
            'auth.signup_email',
            () => ({ userId: user.id, email: user.email }),
            () => sendVerificationEmail({
                toEmail: user.email,
                username: user.username,
                verificationUrl,
            }),
        );

        auditEvent(req, 'auth.signup_success', {
            userId: user.id,
            username: user.username,
            email: user.email,
            role: user.role,
            isEmailVerified: user.isEmailVerified,
        });

        return res.status(201).json({
            message: 'User created. Verification email sent.',
            user,
        });
    } catch (error) {
        auditEvent(req, 'auth.signup_error', { message: String(error && error.message ? error.message : error) });
        return res.status(500).json({ error: 'Signup failed' });
    }
});

router.get('/verify-email', async(req, res) => {
    const token = String((req.query && req.query.token) || '').trim();
    if (!token) {
        return res.status(400).json({ error: 'Missing verification token' });
    }

    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');

    try {
        const user = await prisma.user.findFirst({
            where: {
                emailVerificationTokenHash: tokenHash,
                emailVerificationTokenExpiresAt: {
                    gt: new Date(),
                },
            },
            select: {
                id: true,
                username: true,
                email: true,
                isEmailVerified: true,
            },
        });

        if (!user) {
            auditEvent(req, 'auth.verify_email_rejected', { reason: 'invalid_or_expired_token' });
            return res.status(400).json({ error: 'Invalid or expired verification link' });
        }

        if (!user.isEmailVerified) {
            await prisma.user.update({
                where: { id: user.id },
                data: {
                    isEmailVerified: true,
                    emailVerificationTokenHash: null,
                    emailVerificationTokenExpiresAt: null,
                },
            });
        }

        auditEvent(req, 'auth.verify_email_success', { userId: user.id, email: user.email });
        return res.json({ message: 'Email verified successfully' });
    } catch (error) {
        auditEvent(req, 'auth.verify_email_error', { message: String(error && error.message ? error.message : error) });
        return res.status(500).json({ error: 'Unable to verify email' });
    }
});

router.get('/login', (req, res) => {
    res.sendFile(path.join(__dirname, '../../views', 'connexion.html'));
});

router.get('/forgot-password', (req, res) => {
    return res.sendFile(forgotPasswordViewPath);
});

router.get('/reset-password', (req, res) => {
    return res.sendFile(resetPasswordViewPath);
});

router.get('/resend-verification', (req, res) => {
    return res.sendFile(resendVerificationViewPath);
});

router.post('/forgot-password', globalSensitiveRateLimit, csrfProtection, async(req, res) => {
    const identifier = normalizeIdentity((req.body && (req.body.identifier || req.body.email || req.body.username)) || '');

    if (!identifier) {
        return res.json({ message: 'If the account exists, a reset email has been sent.' });
    }

    // Respond immediately to keep UX fast, then process reset flow in background.
    res.json({ message: 'If the account exists, a reset email has been sent.' });

    setImmediate(async() => {
        try {
            const normalizedEmail = identifier.toLowerCase();
            const user = await prisma.user.findFirst({
                where: {
                    OR: [
                        { email: normalizedEmail },
                        { username: identifier },
                    ],
                },
                select: { id: true, username: true, email: true },
            });

            if (user) {
                const { rawToken, tokenHash } = generateSecureToken();
                const expiresAt = new Date(Date.now() + RESET_PASSWORD_TTL_MS);

                await prisma.user.update({
                    where: { id: user.id },
                    data: {
                        resetPasswordTokenHash: tokenHash,
                        resetPasswordTokenExpiresAt: expiresAt,
                        resetPasswordSentAt: new Date(),
                    },
                });

                const resetUrl = buildResetPasswordUrl(req, rawToken);
                queueEmail(
                    req,
                    'auth.forgot_password_email',
                    () => ({ userId: user.id, email: user.email }),
                    () => sendPasswordResetEmail({
                        toEmail: user.email,
                        username: user.username,
                        resetUrl,
                    }),
                );

                auditEvent(req, 'auth.forgot_password_sent', { userId: user.id, email: user.email });
            } else {
                auditEvent(req, 'auth.forgot_password_unknown_identity', { identifier });
            }
        } catch (error) {
            const message = String(error && error.message ? error.message : error);
            auditEvent(req, 'auth.forgot_password_error', { message });
            logger.warn('Forgot password background flow failed', { message });
        }
    });

    return;
});

router.post('/reset-password', globalSensitiveRateLimit, csrfProtection, async(req, res) => {
    const token = normalizeIdentity(req.body && req.body.token);
    const newPassword = String((req.body && req.body.newPassword) || '');

    if (!token) {
        return res.status(400).json({ error: 'Missing reset token' });
    }

    if (!isValidPassword(newPassword)) {
        return res.status(400).json({ error: 'Invalid password: must contain uppercase, lowercase, number and symbol (min 12 chars)' });
    }

    try {
        const tokenHash = crypto.createHash('sha256').update(token).digest('hex');

        const user = await prisma.user.findFirst({
            where: {
                resetPasswordTokenHash: tokenHash,
                resetPasswordTokenExpiresAt: {
                    gt: new Date(),
                },
            },
            select: { id: true, username: true },
        });

        if (!user) {
            auditEvent(req, 'auth.reset_password_rejected', { reason: 'invalid_or_expired_token' });
            return res.status(400).json({ error: 'Invalid or expired reset link' });
        }

        const passwordHash = await bcrypt.hash(newPassword, 12);

        await prisma.user.update({
            where: { id: user.id },
            data: {
                password: passwordHash,
                resetPasswordTokenHash: null,
                resetPasswordTokenExpiresAt: null,
            },
        });

        auditEvent(req, 'auth.reset_password_success', { userId: user.id, username: user.username });
        return res.json({ message: 'Password has been reset successfully' });
    } catch (error) {
        auditEvent(req, 'auth.reset_password_error', { message: String(error && error.message ? error.message : error) });
        if (isPrismaClientOutdatedForResetFields(error)) {
            return res.status(500).json({
                error: 'Backend update required: run `npx prisma generate` then restart the server.',
            });
        }
        return res.status(500).json({ error: 'Unable to reset password' });
    }
});

router.post('/resend-verification', globalSensitiveRateLimit, csrfProtection, async(req, res) => {
    const identifier = normalizeIdentity((req.body && (req.body.identifier || req.body.email || req.body.username)) || '');

    if (!identifier) {
        return res.status(400).json({ error: 'Missing username or email' });
    }

    // Respond immediately to keep UX fast, then process resend flow in background.
    res.json({ message: 'If the account exists, a verification email has been sent.' });

    setImmediate(async() => {
        try {
            const normalizedEmail = identifier.toLowerCase();
            const user = await prisma.user.findFirst({
                where: {
                    OR: [
                        { email: normalizedEmail },
                        { username: identifier },
                    ],
                },
                select: { id: true, username: true, email: true, isEmailVerified: true },
            });

            if (!user) {
                auditEvent(req, 'auth.resend_verification_unknown_identity', { identifier });
                return;
            }

            if (user.isEmailVerified) {
                return;
            }

            const { rawToken, tokenHash } = generateSecureToken();
            const expiresAt = new Date(Date.now() + EMAIL_VERIFICATION_TTL_MS);

            await prisma.user.update({
                where: { id: user.id },
                data: {
                    emailVerificationTokenHash: tokenHash,
                    emailVerificationTokenExpiresAt: expiresAt,
                    emailVerificationSentAt: new Date(),
                },
            });

            const verificationUrl = buildVerificationUrl(req, rawToken);
            queueEmail(
                req,
                'auth.resend_verification_email',
                () => ({ userId: user.id, email: user.email }),
                () => sendVerificationEmail({
                    toEmail: user.email,
                    username: user.username,
                    verificationUrl,
                }),
            );

            auditEvent(req, 'auth.resend_verification_success', { userId: user.id, email: user.email });
        } catch (error) {
            const message = String(error && error.message ? error.message : error);
            auditEvent(req, 'auth.resend_verification_error', { message });
            logger.warn('Resend verification background flow failed', { message });
        }
    });

    return;
});

// Connexion utilisateur
router.post('/login', globalSensitiveRateLimit, csrfProtection, authRateLimit, validate({ body: schemas.loginBody }), async(req, res) => {
    try {
        // Nettoyage des entrées
        const username = String(req.body.username || '').trim();
        const password = String(req.body.password || '');

        // Vérifie présence des champs
        if (!username || !password) {
            auditEvent(req, 'auth.login_rejected', { reason: 'missing_credentials', username });
            return res.status(400).json({ error: 'Missing credentials' });
        }

        // Recherche utilisateur par username
        const user = await prisma.user.findUnique({
            where: { username },
        });

        // Username inconnu
        if (!user) {
            auditEvent(req, 'auth.login_failed', { reason: 'unknown_username', username });
            return res.status(401).json({ error: 'Invalid credentials' });
        }

        if (!user.isEmailVerified) {
            auditEvent(req, 'auth.login_rejected', { reason: 'email_not_verified', userId: user.id, username });
            return res.status(403).json({ error: 'Please verify your email before login' });
        }

        // Compare mot de passe fourni avec hash stocké
        const validPassword = await bcrypt.compare(password, user.password);
        if (!validPassword) {
            auditEvent(req, 'auth.login_failed', { reason: 'invalid_password', username, userId: user.id });
            return res.status(401).json({ error: 'Invalid credentials' });
        }

        // Régénère la session (protection contre session fixation)
        req.session.regenerate((regenerateError) => {
            if (regenerateError) {
                auditEvent(req, 'auth.login_error', { reason: 'session_regenerate_failed' });
                return res.status(500).json({ error: 'Login failed' });
            }

            // Enregistre l'identité utilisateur dans la session
            req.session.userId = user.id;
            req.session.username = user.username;
            req.session.role = user.role;

            // Login réussi: purge le compteur de tentatives
            loginAttempts.delete(getLoginAttemptKey(req, username));

            auditEvent(req, 'auth.login_success', {
                userId: user.id,
                username: user.username,
                role: user.role,
            });

            // Réponse sans mot de passe
            return res.json({
                message: 'Login successful',
                user: {
                    id: user.id,
                    username: user.username,
                    email: user.email,
                    role: user.role,
                    createdAt: user.createdAt,
                },
            });
        });
    } catch (error) {
        auditEvent(req, 'auth.login_error', { message: String(error && error.message ? error.message : error) });
        return res.status(500).json({ error: 'Login failed' });
    }
});

// Déconnexion: suppression session + cookie
router.post('/logout', csrfProtection, (req, res) => {
    if (!req.session) {
        auditEvent(req, 'auth.logout_success', { hadSession: false });
        return res.json({ message: 'Logged out' });
    }

    const actor = {
        userId: req.session.userId || null,
        username: req.session.username || null,
        role: req.session.role || null,
    };

    req.session.destroy(() => {
        auditEvent(req, 'auth.logout_success', { hadSession: true, ...actor });
        // Supprime explicitement le cookie côté client
        res.clearCookie('postit.sid', {
            httpOnly: true,
            sameSite: 'lax',
            secure: process.env.NODE_ENV === 'production',
            path: '/',
        });
        return res.json({ message: 'Logged out' });
    });
});

// État de session: permet au front de savoir si utilisateur connecté
router.get('/me', async(req, res) => {
    // Pas de session active
    if (!req.session || !req.session.userId) {
        return res.json({ authenticated: false, user: null });
    }

    try {
        // Recharge l'utilisateur depuis la base (au cas où il a été supprimé/modifié)
        const user = await prisma.user.findUnique({
            where: { id: req.session.userId },
            select: {
                id: true,
                username: true,
                email: true,
                role: true,
                createdAt: true,
                _count: {
                    select: { postIts: true }
                }
            },
        });

        if (!user) {
            return res.json({ authenticated: false, user: null });
        }

        return res.json({ authenticated: true, user });
    } catch (error) {
        return res.status(500).json({ error: 'Unable to read session user' });
    }
});

// Fournit un token CSRF à envoyer dans l'en-tête x-csrf-token des requêtes POST
router.get('/csrf-token', csrfProtection, (req, res) => {
    return res.json({ csrfToken: req.csrfToken() });
});

// --- NOUVELLES ROUTES POUR LE PROFIL ---

// Mise à jour du profil (Username, Email, Password)
router.post('/update-profile', csrfProtection, async(req, res) => {
    if (!req.session || !req.session.userId) {
        return res.status(401).json({ error: 'Unauthorized' });
    }

    const { type, value } = req.body;
    const userId = req.session.userId;

    try {
        let dataToUpdate = {};

        if (type === 'username') {
            if (!isValidUsername(value)) {
                return res.status(400).json({ error: 'Invalid username format' });
            }
            // Vérifier si déjà pris
            const existing = await prisma.user.findUnique({ where: { username: value } });
            if (existing) return res.status(409).json({ error: 'Username already taken' });

            dataToUpdate = { username: value };
            req.session.username = value; // Update session
        } else if (type === 'email') {
            if (!isValidEmail(value)) {
                return res.status(400).json({ error: 'Invalid email format' });
            }
            const existing = await prisma.user.findUnique({ where: { email: value } });
            if (existing) return res.status(409).json({ error: 'Email already taken' });

            dataToUpdate = { email: value };
        } else if (type === 'password') {
            const { oldPassword } = req.body; // Récupéré depuis le JS

            if (!oldPassword || !value) {
                return res.status(400).json({ error: 'Missing current or new password' });
            }

            // 1. Récupérer l'utilisateur (avec son hash actuel)
            const user = await prisma.user.findUnique({ where: { id: userId } });

            // 2. Vérifier si l'ancien mot de passe est correct
            const isMatch = await bcrypt.compare(oldPassword, user.password);
            if (!isMatch) {
                return res.status(401).json({ error: 'Current password incorrect' });
            }

            // 3. Valider la force du nouveau mot de passe
            if (!isValidPassword(value)) {
                return res.status(400).json({ error: 'New password too weak' });
            }

            // 4. Hasher et sauvegarder
            const hashedPassword = await bcrypt.hash(value, 12);
            dataToUpdate = { password: hashedPassword };
        } else {
            return res.status(400).json({ error: 'Invalid update type' });
        }

        await prisma.user.update({
            where: { id: userId },
            data: dataToUpdate
        });

        auditEvent(req, 'auth.profile_updated', { userId, type });
        return res.json({ message: 'Profile updated successfully' });

    } catch (error) {
        console.error(error);
        return res.status(500).json({ error: 'Failed to update profile' });
    }
});

// Suppression définitive du compte
// Dans ta route router.post('/delete-account', ...)
router.post('/delete-account', csrfProtection, async(req, res) => {
    if (!req.session || !req.session.userId) {
        return res.status(401).json({ error: 'Non autorisé' });
    }

    const { value } = req.body; // C'est le mot de passe envoyé par le front
    const userId = req.session.userId;

    try {
        // 1. Récupérer l'utilisateur
        const user = await prisma.user.findUnique({ where: { id: userId } });

        // 2. Vérifier le mot de passe
        const isMatch = await bcrypt.compare(value, user.password);
        if (!isMatch) {
            return res.status(401).json({ error: 'Mot de passe incorrect. Suppression annulée.' });
        }

        // 3. Procéder à la suppression
        await prisma.user.delete({ where: { id: userId } });

        req.session.destroy(() => {
            res.clearCookie('postit.sid');
            return res.json({ message: 'Compte supprimé' });
        });
    } catch (error) {
        return res.status(500).json({ error: 'Échec de la suppression' });
    }
});

// --- ROUTES ADMINISTRATION ---

/**
 * Récupère tous les utilisateurs pour le tableau de bord admin
 * Seul un utilisateur avec le rôle 'ADMIN' peut y accéder
 */
router.get('/admin/users', async(req, res) => {
    if (!req.session || req.session.role !== 'ADMIN') {
        auditEvent(req, 'admin.access_denied', { reason: 'insufficient_role', path: '/admin/users' });
        return res.status(403).json({ error: 'Accès interdit : Réservé aux administrateurs' });
    }

    try {
        const users = await prisma.user.findMany({
            select: {
                id: true,
                username: true,
                email: true,
                role: true,
                isEmailVerified: true, // Ajouté pour correspondre aux spécificités du fichier B
                createdAt: true,
                _count: {
                    select: { postIts: true }
                }
            },
            orderBy: { createdAt: 'desc' }
        });
        res.json(users);
    } catch (error) {
        logger.error('Erreur récupération utilisateurs admin:', error);
        res.status(500).json({ error: 'Erreur lors de la récupération des utilisateurs' });
    }
});

/**
 * Modifie le rôle d'un utilisateur (GUEST, USER, ADMIN)
 */
router.post('/admin/update-role', csrfProtection, async(req, res) => {
    if (!req.session || req.session.role !== 'ADMIN') {
        auditEvent(req, 'admin.access_denied', { reason: 'insufficient_role', path: '/admin/update-role' });
        return res.status(403).json({ error: 'Accès interdit' });
    }

    const { userId, newRole } = req.body;

    const validRoles = ['GUEST', 'USER', 'ADMIN'];
    if (!validRoles.includes(newRole)) {
        return res.status(400).json({ error: 'Rôle invalide' });
    }

    try {
        // Empêcher un admin de s'auto-rétrograder pour éviter de bloquer le système
        if (userId === req.session.userId && newRole !== 'ADMIN') {
            return res.status(400).json({ error: 'Vous ne pouvez pas retirer vos propres droits administrateur' });
        }

        const updatedUser = await prisma.user.update({
            where: { id: userId },
            data: { role: newRole }
        });

        auditEvent(req, 'admin.role_updated', {
            targetUserId: userId,
            targetUsername: updatedUser.username,
            newRole
        });

        res.json({ message: 'Rôle mis à jour avec succès' });
    } catch (error) {
        logger.error('Erreur mise à jour rôle admin:', error);
        res.status(500).json({ error: 'Erreur lors de la mise à jour du rôle' });
    }
});

/**
 * Supprime un utilisateur (admin seulement)
 */
router.post('/admin/delete-user', csrfProtection, async(req, res) => {
    if (!req.session || req.session.role !== 'ADMIN') {
        auditEvent(req, 'admin.access_denied', { reason: 'insufficient_role', path: '/admin/delete-user' });
        return res.status(403).json({ error: 'Accès interdit' });
    }

    const { userId } = req.body;

    try {
        // Empêcher un admin de se supprimer lui-même
        if (userId === req.session.userId) {
            return res.status(400).json({ error: 'Vous ne pouvez pas vous supprimer vous-même' });
        }

        // Récupérer l'utilisateur avant suppression
        const user = await prisma.user.findUnique({
            where: { id: userId },
            select: { username: true, email: true }
        });

        if (!user) {
            return res.status(404).json({ error: 'Utilisateur non trouvé' });
        }

        // Supprimer tous les posts de l'utilisateur d'abord
        await prisma.postIt.deleteMany({
            where: { authorId: userId }
        });

        // Supprimer l'utilisateur
        await prisma.user.delete({
            where: { id: userId }
        });

        auditEvent(req, 'admin.user_deleted', {
            targetUserId: userId,
            targetUsername: user.username,
            targetEmail: user.email
        });

        res.json({ message: 'Utilisateur supprimé avec succès' });
    } catch (error) {
        logger.error('Erreur suppression utilisateur admin:', error);
        res.status(500).json({ error: 'Erreur lors de la suppression de l\'utilisateur' });
    }
});

module.exports = router;