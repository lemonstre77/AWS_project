const createDOMPurify = require('dompurify');
const { JSDOM } = require('jsdom');

const domWindow = new JSDOM('').window;
const DOMPurify = createDOMPurify(domWindow);

function sanitizePostitText(input) {
    const raw = typeof input === 'string' ? input : String(input || '');
    const sanitized = DOMPurify.sanitize(raw, {
        ALLOWED_TAGS: [],
        ALLOWED_ATTR: [],
        KEEP_CONTENT: true,
    });

    return sanitized
        .replace(/\r\n/g, '\n')
        .trim();
}

module.exports = {
    sanitizePostitText,
};