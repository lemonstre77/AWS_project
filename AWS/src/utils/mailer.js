const { logger } = require('./logger');

let nodemailerInstance = null;
let cachedTransporter = null;
let cachedTransporterKey = null;

async function sendViaResend({ toEmail, subject, html, text }) {
    const apiKey = String(process.env.RESEND_API_KEY || '').trim();
    const fromEmail = String(process.env.MAIL_FROM || process.env.SMTP_USER || '').trim();
    if (!apiKey || !fromEmail) {
        return { sent: false, skipped: true };
    }

    const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({
            from: fromEmail,
            to: [toEmail],
            subject,
            html,
            text,
        }),
    });

    if (!response.ok) {
        const body = await response.text();
        throw new Error(`Resend API error ${response.status}: ${body}`);
    }

    return { sent: true, via: 'resend' };
}

function getBaseSmtpConfig() {
    const host = String(process.env.SMTP_HOST || '').trim();
    const port = Number(process.env.SMTP_PORT || 587);
    const user = String(process.env.SMTP_USER || '').trim();
    const pass = String(process.env.SMTP_PASS || '').trim();
    const secure = String(process.env.SMTP_SECURE || '').toLowerCase() === 'true';
    const connectionTimeout = Number(process.env.SMTP_CONNECTION_TIMEOUT_MS || 5000);
    const greetingTimeout = Number(process.env.SMTP_GREETING_TIMEOUT_MS || 5000);
    const socketTimeout = Number(process.env.SMTP_SOCKET_TIMEOUT_MS || 10000);

    return {
        host,
        port,
        user,
        pass,
        secure,
        connectionTimeout,
        greetingTimeout,
        socketTimeout,
    };
}

function getNodemailer() {
    if (nodemailerInstance) {
        return nodemailerInstance;
    }

    try {
        nodemailerInstance = require('nodemailer');
        return nodemailerInstance;
    } catch (error) {
        logger.warn('nodemailer is not installed. Email sending disabled until dependency is installed.', {
            error: error && error.message ? error.message : String(error),
        });
        return null;
    }
}

function buildTransporter(config = getBaseSmtpConfig()) {
    const nodemailer = getNodemailer();
    const {
        host,
        port,
        user,
        pass,
        secure,
        connectionTimeout,
        greetingTimeout,
        socketTimeout,
    } = config;

    if (!nodemailer || !host || !user || !pass || !Number.isFinite(port)) {
        cachedTransporter = null;
        cachedTransporterKey = null;
        return null;
    }

    const transporterKey = [host, String(port), user, secure ? 'secure' : 'insecure'].join('|');
    if (cachedTransporter && cachedTransporterKey === transporterKey) {
        return cachedTransporter;
    }

    cachedTransporter = nodemailer.createTransport({
        host,
        port,
        secure,
        pool: true,
        maxConnections: Number(process.env.SMTP_MAX_CONNECTIONS || 3),
        maxMessages: Number(process.env.SMTP_MAX_MESSAGES || 100),
        connectionTimeout,
        greetingTimeout,
        socketTimeout,
        tls: {
            minVersion: 'TLSv1.2',
            servername: host,
        },
        auth: {
            user,
            pass,
        },
    });

    cachedTransporterKey = transporterKey;
    return cachedTransporter;
}

function buildFallbackConfigs(baseConfig) {
    const normalizeConfig = (cfg) => {
        const normalized = {...cfg };
        if (normalized.port === 465) {
            normalized.secure = true;
        }
        if (normalized.port === 587) {
            normalized.secure = false;
        }
        return normalized;
    };

    const isGmail = String(baseConfig.host || '').toLowerCase() === 'smtp.gmail.com';
    const configs = [];
    if (isGmail) {
        // Try STARTTLS first, then implicit SSL for maximum compatibility.
        configs.push(normalizeConfig({...baseConfig, port: 587, secure: false }));
        configs.push(normalizeConfig({...baseConfig, port: 465, secure: true }));
    } else {
        configs.push(normalizeConfig(baseConfig));
    }

    const seen = new Set();
    return configs.filter((cfg) => {
        const key = `${cfg.host}|${cfg.port}|${cfg.secure ? 'secure' : 'insecure'}|${cfg.user}`;
        if (seen.has(key)) {
            return false;
        }
        seen.add(key);
        return true;
    });
}

function isRetryableSmtpError(error) {
    const code = String(error && error.code ? error.code : '').toUpperCase();
    const message = String(error && error.message ? error.message : error || '').toLowerCase();
    if (code === 'EAUTH') {
        return false;
    }
    return (
        code === 'ETIMEDOUT' ||
        code === 'ESOCKET' ||
        code === 'ECONNECTION' ||
        code === 'ECONNRESET' ||
        code === 'ECONNREFUSED' ||
        message.includes('timeout') ||
        message.includes('socket') ||
        message.includes('connection') ||
        message.includes('wrong version number') ||
        message.includes('ssl routines')
    );
}

async function sendEmailWithFallback(mailOptions) {
    const baseConfig = getBaseSmtpConfig();
    const transporterCandidates = buildFallbackConfigs(baseConfig);
    let lastError = null;

    for (const config of transporterCandidates) {
        const transporter = buildTransporter(config);
        if (!transporter) {
            return { sent: false, fallback: true };
        }

        try {
            await transporter.sendMail(mailOptions);
            return { sent: true, fallback: transporterCandidates.length > 1 && config !== transporterCandidates[0] };
        } catch (error) {
            lastError = error;
            if (!isRetryableSmtpError(error)) {
                throw error;
            }
            logger.warn('SMTP timeout, trying next SMTP config if available', {
                host: config.host,
                port: config.port,
                secure: config.secure,
                code: String(error && error.code ? error.code : ''),
                message: String(error && error.message ? error.message : error),
            });
        }
    }

    throw lastError || new Error('Unable to send email');
}

async function sendVerificationEmail({ toEmail, username, verificationUrl }) {
    const fromEmail = String(process.env.MAIL_FROM || process.env.SMTP_USER || '').trim();
    if (!toEmail || !verificationUrl) {
        throw new Error('Missing email verification payload');
    }

    const transporter = buildTransporter();

    const subject = 'Vérifie ton email - Postit App';
    const text = [
        `Bonjour ${username || ''},`,
        '',
        'Clique sur ce lien pour vérifier ton compte :',
        verificationUrl,
        '',
        'Ce lien expire dans 15 minutes.',
        '',
        'Si ce n\'est pas toi, ignore cet email.',
    ].join('\n');

    const html = `
        <p>Bonjour ${username || ''},</p>
        <p>Clique sur ce lien pour vérifier ton compte :</p>
        <p><a href="${verificationUrl}">${verificationUrl}</a></p>
        <p>Ce lien expire dans 15 minutes.</p>
        <p>Si ce n'est pas toi, ignore cet email.</p>
    `;

    if (!fromEmail) {
        logger.warn('SMTP not configured. Verification email not sent.', {
            toEmail,
            username: username || null,
        });
        return { sent: false, fallback: true };
    }

    if (transporter) {
        try {
            await sendEmailWithFallback({
                from: fromEmail,
                to: toEmail,
                subject,
                text,
                html,
            });
            return { sent: true, fallback: false };
        } catch (error) {
            logger.warn('SMTP send failed, trying Resend API fallback', {
                message: String(error && error.message ? error.message : error),
            });
        }
    }

    const resendResult = await sendViaResend({ toEmail, subject, html, text });
    if (resendResult.sent) {
        return { sent: true, fallback: false };
    }

    return { sent: false, fallback: true };
}

async function sendPasswordResetEmail({ toEmail, username, resetUrl }) {
    const fromEmail = String(process.env.MAIL_FROM || process.env.SMTP_USER || '').trim();
    if (!toEmail || !resetUrl) {
        throw new Error('Missing password reset payload');
    }

    const transporter = buildTransporter();

    const subject = 'Réinitialisation du mot de passe - Postit App';
    const text = [
        `Bonjour ${username || ''},`,
        '',
        'Clique sur ce lien pour réinitialiser ton mot de passe :',
        resetUrl,
        '',
        'Ce lien expire dans 15 minutes.',
        '',
        'Si ce n\'est pas toi, ignore cet email.',
    ].join('\n');

    const html = `
        <p>Bonjour ${username || ''},</p>
        <p>Clique sur ce lien pour réinitialiser ton mot de passe :</p>
        <p><a href="${resetUrl}">${resetUrl}</a></p>
        <p>Ce lien expire dans 15 minutes.</p>
        <p>Si ce n'est pas toi, ignore cet email.</p>
    `;

    if (!fromEmail) {
        logger.warn('SMTP not configured. Password reset email not sent.', {
            toEmail,
            username: username || null,
        });
        return { sent: false, fallback: true };
    }

    if (transporter) {
        try {
            await sendEmailWithFallback({
                from: fromEmail,
                to: toEmail,
                subject,
                text,
                html,
            });
            return { sent: true, fallback: false };
        } catch (error) {
            logger.warn('SMTP send failed, trying Resend API fallback', {
                message: String(error && error.message ? error.message : error),
            });
        }
    }

    const resendResult = await sendViaResend({ toEmail, subject, html, text });
    if (resendResult.sent) {
        return { sent: true, fallback: false };
    }

    return { sent: false, fallback: true };
}

module.exports = {
    sendVerificationEmail,
    sendPasswordResetEmail,
};