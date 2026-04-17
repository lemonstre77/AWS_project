// Middleware de vérification d'authentification
const { auditEvent } = require('../utils/audit');
const prisma = require('../db/client');

/**
 * Middleware: Vérifier que l'utilisateur est connecté
 * Vérifie que req.session.userId existe
 * Retourne 401 si pas de session active
 */
const requireLogin = (req, res, next) => {
    if (!req.session || !req.session.userId) {
        auditEvent(req, 'auth.require_login_rejected', {
            reason: 'authentication_required',
            method: req && req.method ? req.method : 'UNKNOWN',
            path: req && req.originalUrl ? req.originalUrl : 'unknown',
        });
        return res.status(401).json({ error: 'Authentication required' });
    }
    // L'utilisateur est connecté, on continue
    next();
};

/**
 * Middleware: Vérifier que l'utilisateur est admin
 * Dépend de requireLogin pour fonctionner
 * Retourne 403 si l'utilisateur n'est pas admin
 */
const requireAdmin = async(req, res, next) => {
    if (!req.session || !req.session.userId) {
        auditEvent(req, 'auth.require_admin_rejected', {
            reason: 'authentication_required',
            method: req && req.method ? req.method : 'UNKNOWN',
            path: req && req.originalUrl ? req.originalUrl : 'unknown',
        });
        return res.status(401).json({ error: 'Authentication required' });
    }

    try {
        const user = await prisma.user.findUnique({
            where: { id: req.session.userId },
            select: { role: true },
        });

        if (!user) {
            auditEvent(req, 'auth.require_admin_rejected', {
                reason: 'session_user_not_found',
                method: req && req.method ? req.method : 'UNKNOWN',
                path: req && req.originalUrl ? req.originalUrl : 'unknown',
            });
            return res.status(401).json({ error: 'Authentication required' });
        }

        const currentRole = String(user.role || '').toUpperCase();
        req.session.role = currentRole;

        if (currentRole !== 'ADMIN') {
            auditEvent(req, 'auth.require_admin_rejected', {
                reason: 'admin_required',
                actorRole: currentRole || null,
                method: req && req.method ? req.method : 'UNKNOWN',
                path: req && req.originalUrl ? req.originalUrl : 'unknown',
            });
            return res.status(403).json({ error: 'Admin access required' });
        }

        return next();
    } catch (error) {
        auditEvent(req, 'auth.require_admin_error', {
            method: req && req.method ? req.method : 'UNKNOWN',
            path: req && req.originalUrl ? req.originalUrl : 'unknown',
            message: String(error && error.message ? error.message : error),
        });
        return res.status(500).json({ error: 'Authorization check failed' });
    }
};

module.exports = {
    requireLogin,
    requireAdmin,
};