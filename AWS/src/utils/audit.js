const fs = require('fs');
const path = require('path');
const { logger } = require('./logger');

const auditEnabled = String(process.env.AUDIT_LOG_ENABLED || 'true').toLowerCase() !== 'false';
const auditDir = path.join(__dirname, '..', '..', 'logs', 'rotation');
const auditFile = path.join(auditDir, 'audit.log');
const accessFile = path.join(auditDir, 'access.log');

function normalizeIp(ip) {
    return String(ip || 'unknown').trim() || 'unknown';
}

function normalizeUserAgent(userAgent) {
    return String(userAgent || '').slice(0, 300);
}

function normalizeAction(action) {
    return String(action || '').trim().toLowerCase() || 'unknown';
}

function safeDetails(details) {
    if (!details || typeof details !== 'object') {
        return {};
    }
    const clone = {...details };
    delete clone.password;
    delete clone.passwordHash;
    delete clone.token;
    delete clone.csrfToken;
    return clone;
}

function writeLine(payload, method = 'UNKNOWN') {
    if (!auditEnabled) {
        return;
    }

    try {
        if (!fs.existsSync(auditDir)) {
            fs.mkdirSync(auditDir, { recursive: true });
        }

        // GET methods go to access.log, others go to audit.log
        const targetFile = method === 'GET' ? accessFile : auditFile;
        fs.appendFileSync(targetFile, `${JSON.stringify(payload)}\n`, 'utf8');
    } catch (error) {
        if (process.env.NODE_ENV !== 'test') {
            logger.error('Audit log write failed', { error: error.message });
        }
    }
}

function auditEvent(req, action, details = {}) {
    const method = req && req.method ? req.method : 'UNKNOWN';
    const guestId = req && req.session && req.session.guestId ? String(req.session.guestId) : null;
    const actorRole = req && req.session && req.session.role ? String(req.session.role) : (guestId ? 'GUEST' : null);
    const payload = {
        timestamp: new Date().toISOString(),
        action: normalizeAction(action),
        method: method,
        path: req && req.originalUrl ? req.originalUrl : 'unknown',
        ip: normalizeIp(req && req.ip),
        userAgent: normalizeUserAgent(req && req.get && req.get('user-agent')),
        actor: {
            userId: req && req.session && req.session.userId ? String(req.session.userId) : null,
            guestId,
            username: req && req.session && req.session.username ? String(req.session.username) : null,
            role: actorRole,
        },
        details: safeDetails({
            ...(details || {}),
            guestId,
        }),
    };

    writeLine(payload, method);
}

module.exports = {
    auditEvent,
};