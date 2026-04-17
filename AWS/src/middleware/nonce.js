const crypto = require('crypto');

function nonceMiddleware(req, res, next) {
    const nonce = crypto.randomBytes(16).toString('base64');
    res.locals.cspNonce = nonce;
    next();
}

function injectNonceIntoHtmlMiddleware(req, res, next) {
    const originalSend = res.send.bind(res);

    res.send = (body) => {
        const nonce = res.locals && res.locals.cspNonce ? String(res.locals.cspNonce) : '';
        const contentType = String(res.getHeader('Content-Type') || '').toLowerCase();
        const isHtmlBody = typeof body === 'string' && (contentType.includes('text/html') || body.trim().startsWith('<'));

        if (!nonce || !isHtmlBody) {
            return originalSend(body);
        }

        let html = body;
        html = html.replace(/<script(?![^>]*\bnonce=)([^>]*)>/gi, `<script nonce="${nonce}"$1>`);
        html = html.replace(/<style(?![^>]*\bnonce=)([^>]*)>/gi, `<style nonce="${nonce}"$1>`);

        return originalSend(html);
    };

    next();
}

module.exports = {
    nonceMiddleware,
    injectNonceIntoHtmlMiddleware,
};