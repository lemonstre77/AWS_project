// Charge les variables d'environnement depuis le fichier .env
require('dotenv').config();

// Module HTTPS et système de fichiers
const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Server } = require('socket.io');

// Framework HTTP principal
const express = require('express');
// Gestion des sessions utilisateur (cookie + stockage session)
const session = require('express-session');
// Store de session MongoDB (persistant)
const connectMongo = require('connect-mongo');
const MongoStore = connectMongo.default || connectMongo;
// Ajoute des en-têtes HTTP de sécurité
const helmet = require('helmet');
const { logger } = require('./utils/logger');
const { nonceMiddleware, injectNonceIntoHtmlMiddleware } = require('./middleware/nonce');
const { requireAdmin } = require('./middleware/auth');
// Routeur dédié à l'authentification
const authRoutes = require('./routes/auth');
// Routeur des post-its
const postitsRoutes = require('./routes/postits');
// Routeur d'administration (gestion des droits)
const adminRoutes = require('./routes/admin');

const app = express();
// Port du serveur (fallback à 3000)
const port = Number(process.env.PORT || 3000);
// Indique si l'application tourne en mode production
const isProduction = process.env.NODE_ENV === 'production';
const sessionCollection = process.env.SESSION_COLLECTION || 'sessions';
const sessionTtlSeconds = Number(process.env.SESSION_TTL_SECONDS || 86400);
const trustProxyEnabled = String(process.env.TRUST_PROXY || '').toLowerCase() === 'true';
const sessionSecret = String(process.env.SESSION_SECRET || '').trim();
// On cloud hosts (Render, Railway, Fly, etc.), TLS is terminated by the platform.
// The app itself must listen on plain HTTP in production.
const useHttps = !isProduction && String(process.env.USE_HTTPS || '').toLowerCase() === 'true';

// En production, on exige un secret de session fort (>= 32 caractères)
if (!sessionSecret || sessionSecret.length < 32) {
    throw new Error('SESSION_SECRET must be set and at least 32 characters in all environments');
}

if (isProduction && trustProxyEnabled) {
    app.set('trust proxy', 1);
}
// Retire l'en-tête "X-Powered-By: Express" pour moins exposer la stack
app.disable('x-powered-by');
// Active les protections HTTP standards (clickjacking, MIME sniffing, etc.)
app.use(helmet());

// Parse les payload JSON (taille limitée pour réduire l'abus)
app.use(express.json({ limit: '20kb' }));
// Parse les formulaires URL-encoded (taille limitée)
app.use(express.urlencoded({ extended: false, limit: '20kb' }));
// Sert les assets frontend (CSS/JS)
app.use('/public', express.static(path.join(__dirname, '..', 'public')));

// Store persistant des sessions dans MongoDB
const sessionStore = MongoStore.create({
    mongoUrl: process.env.DATABASE_URL,
    collectionName: sessionCollection,
    ttl: sessionTtlSeconds,
    autoRemove: 'native',
});

sessionStore.on('error', (error) => {
    logger.error('Session store error', { error: error && error.message ? error.message : String(error) });
});

app.use(
    session({
        // Secret de signature des cookies de session
        secret: sessionSecret,
        // Nom du cookie de session
        name: 'postit.sid',
        // Ne sauve pas la session si elle n'a pas été modifiée
        resave: false,
        // Ne crée pas une session vide pour les visiteurs anonymes
        saveUninitialized: false,
        // Persiste les sessions dans MongoDB (au lieu mémoire RAM)
        store: sessionStore,
        cookie: {
            // Cookie inaccessible via JavaScript navigateur (protège contre XSS)
            httpOnly: true,
            // Réduit les risques CSRF sur les requêtes cross-site
            sameSite: 'lax',
            // Cookie envoyé seulement en HTTPS en production
            secure: isProduction,
            // Durée de vie du cookie: 24h
            maxAge: 1000 * 60 * 60 * 24,
        },
    }),
);

app.use((req, res, next) => {
    // 1. Si l'utilisateur n'est PAS connecté (pas de userId en session)
    if (req.session && !req.session.userId) {
        // On garde ta logique de Guest
        if (!req.session.guestId) {
            req.session.guestId = `guest_${crypto.randomBytes(12).toString('hex')}`;
        }
        if (!req.session.role) {
            req.session.role = 'GUEST';
        }
    }

    // 2. Transmettre les infos à TOUTES les vues (EJS/HTML)
    // res.locals rend ces variables accessibles directement dans ton HTML/EJS
    res.locals.isAuthenticated = !!req.session.userId;
    res.locals.currentUserId = req.session.userId || null;
    res.locals.currentUserRole = req.session.role || 'GUEST';
    res.locals.currentUsername = req.session.username || 'Invité';

    next();
});

// Routes préfixées (usage recommandé)
app.use('/auth', authRoutes);
app.use('/postits', postitsRoutes);
app.use('/admin', adminRoutes);

// Gestion centralisée des erreurs CSRF
app.use((error, req, res, next) => {
    if (error && error.code === 'EBADCSRFTOKEN') {
        return res.status(403).json({ error: 'Invalid CSRF token' });
    }
    return next(error);
});

// Route de test de disponibilité du backend
app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, '../views', 'acceuil.html'));
});

app.get('/login', (req, res) => {
    res.sendFile(path.join(__dirname, '../views', 'connexion.html'));
});

app.get('/signup', (req, res) => {
    res.sendFile(path.join(__dirname, '../views', 'inscription.html'));
});

app.get('/inscription', (req, res) => {
    res.sendFile(path.join(__dirname, '../views', 'inscription.html'));
});

app.get('/forgot-password', (req, res) => {
    res.sendFile(path.join(__dirname, '../views', 'forgot-password.html'));
});

app.get('/resend-verification', (req, res) => {
    res.sendFile(path.join(__dirname, '../views', 'resend-verification.html'));
});

app.get('/reset-password', (req, res) => {
    res.sendFile(path.join(__dirname, '../views', 'reset-password.html'));
});

app.get('/verify-email', (req, res) => {
    const token = String((req.query && req.query.token) || '');
    if (token) {
        return res.redirect(`/auth/verify-email?token=${encodeURIComponent(token)}`);
    }
    return res.redirect('/auth/verify-email');
});

app.get('/admin', (req, res) => {
    res.sendFile(path.join(__dirname, '../views', 'admin.html'));
});

app.get('/settings', (req, res) => {
    res.sendFile(path.join(__dirname, '../views', 'settings.html'));
});

// termes
app.get('/termes', (req, res) => {
    res.sendFile(path.join(__dirname, '../views', 'termes.html'));
});

const ioConfig = {
    cors: {
        origin: true,
        credentials: true,
    },
};

function getBoardRoomName(boardId) {
    return `board:${boardId}`;
}

function isValidObjectId(value) {
    return /^[a-f\d]{24}$/i.test(String(value || '').trim());
}

const attachSocketIo = (server) => {
    const io = new Server(server, ioConfig);
    app.set('io', io);
    io.on('connection', (socket) => {
        logger.info('WebSocket client connected', { socketId: socket.id });
        console.log('[Socket.io] Client connected:', socket.id);

        socket.on('board:join', (boardId) => {
            const roomId = String(boardId || '').trim();
            console.log('[Socket.io] board:join event:', { socketId: socket.id, boardId: roomId });

            if (!isValidObjectId(roomId)) {
                console.warn('[Socket.io] Invalid board ID format:', roomId);
                return;
            }
            const roomName = getBoardRoomName(roomId);
            socket.join(roomName);
            console.log('[Socket.io] Socket joined room:', { socketId: socket.id, room: roomName });
            logger.info('Socket joined board room', { socketId: socket.id, boardId: roomId, room: roomName });
        });

        socket.on('board:subscribe', (payload) => {
            const boardId = String(payload && payload.boardId ? payload.boardId : '').trim();
            console.log('[Socket.io] board:subscribe event:', { socketId: socket.id, boardId });

            if (!isValidObjectId(boardId)) {
                console.warn('[Socket.io] Invalid board ID format:', boardId);
                return;
            }
            const roomName = getBoardRoomName(boardId);
            socket.join(roomName);
            console.log('[Socket.io] Socket subscribed to room:', { socketId: socket.id, room: roomName });
        });

        socket.on('board:unsubscribe', (payload) => {
            const boardId = String(payload && payload.boardId ? payload.boardId : '').trim();
            console.log('[Socket.io] board:unsubscribe event:', { socketId: socket.id, boardId });

            if (!isValidObjectId(boardId)) {
                console.warn('[Socket.io] Invalid board ID format:', boardId);
                return;
            }
            const roomName = getBoardRoomName(boardId);
            socket.leave(roomName);
            console.log('[Socket.io] Socket left room:', { socketId: socket.id, room: roomName });
        });

        socket.on('disconnect', (reason) => {
            console.log('[Socket.io] Client disconnected:', { socketId: socket.id, reason });
            logger.info('WebSocket client disconnected', { socketId: socket.id, reason });
        });
    });
};

const startServer = (server, protocol) => {
    server.listen(port, () => {
        logger.info(`Server running on ${protocol}://localhost:${port}`);
    });
};

if (useHttps) {
    const certPath = path.join(__dirname, '..', 'cert', 'server.cert');
    const keyPath = path.join(__dirname, '..', 'cert', 'server.key');

    try {
        const cert = fs.readFileSync(certPath);
        const key = fs.readFileSync(keyPath);
        const httpsServer = https.createServer({ cert, key }, app);
        attachSocketIo(httpsServer);
        startServer(httpsServer, 'https');
    } catch (error) {
        logger.error('HTTPS startup error', { error: error && error.message ? error.message : String(error) });
        logger.error('Run: node generate-cert.js');
        process.exit(1);
    }
} else {
    const httpServer = http.createServer(app);
    attachSocketIo(httpServer);
    startServer(httpServer, 'http');
}