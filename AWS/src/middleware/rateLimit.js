const windowMs = Number(process.env.GLOBAL_RATE_LIMIT_WINDOW_MS || process.env.RATE_LIMIT_WINDOW_MS || 15 * 60 * 1000);
const maxRequests = Number(process.env.GLOBAL_RATE_LIMIT_MAX_REQUESTS || process.env.RATE_LIMIT_MAX_REQUESTS || 100);

const bucketByIp = new Map();

function nowMs() {
    return Date.now();
}

function getClientIp(req) {
    return String((req && req.ip) || 'unknown').trim() || 'unknown';
}

function consume(ip) {
    const now = nowMs();
    const existing = bucketByIp.get(ip);

    if (!existing || now - existing.startedAt >= windowMs) {
        const fresh = { count: 1, startedAt: now };
        bucketByIp.set(ip, fresh);
        return { allowed: true, count: fresh.count, startedAt: fresh.startedAt };
    }

    existing.count += 1;
    bucketByIp.set(ip, existing);

    if (existing.count > maxRequests) {
        return { allowed: false, count: existing.count, startedAt: existing.startedAt };
    }

    return { allowed: true, count: existing.count, startedAt: existing.startedAt };
}

function globalSensitiveRateLimit(req, res, next) {
    const ip = getClientIp(req);
    const result = consume(ip);

    if (result.allowed) {
        return next();
    }

    const retryAfterSeconds = Math.max(1, Math.ceil((result.startedAt + windowMs - nowMs()) / 1000));
    res.set('Retry-After', String(retryAfterSeconds));
    return res.status(429).json({
        error: 'Too many requests, try again later',
        retryAfterSeconds,
    });
}

function cleanupExpiredBuckets() {
    const now = nowMs();
    for (const [ip, state] of bucketByIp.entries()) {
        if (!state || now - state.startedAt >= windowMs) {
            bucketByIp.delete(ip);
        }
    }
}

const cleanupTimer = setInterval(cleanupExpiredBuckets, Math.max(30000, windowMs));
if (typeof cleanupTimer.unref === 'function') {
    cleanupTimer.unref();
}

module.exports = {
    globalSensitiveRateLimit,
};