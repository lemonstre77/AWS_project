require('dotenv').config();
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const { PrismaClient } = require('@prisma/client');
const { sendVerificationEmail } = require('../src/utils/mailer');

const prisma = new PrismaClient();
const EMAIL_VERIFICATION_TTL_MS = 15 * 60 * 1000;

function generateEmailVerificationToken() {
    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    return { rawToken, tokenHash };
}

function buildVerificationUrl(baseUrl, token) {
    return `${baseUrl}/verify-email?token=${encodeURIComponent(token)}`;
}

function isValidEmail(email) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || '').trim());
}

function isValidUsername(username) {
    return /^[a-zA-Z0-9_-]{3,30}$/.test(String(username || '').trim());
}

function isStrongPassword(password) {
    return /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z\d]).{12,}$/.test(String(password || ''));
}

async function main() {
    const username = String(process.env.BOOTSTRAP_ADMIN_USERNAME || '').trim();
    const email = String(process.env.BOOTSTRAP_ADMIN_EMAIL || '').trim().toLowerCase();
    const password = String(process.env.BOOTSTRAP_ADMIN_PASSWORD || '');

    if (!isValidUsername(username)) {
        throw new Error('Invalid BOOTSTRAP_ADMIN_USERNAME (3-30 chars, letters/digits/_/-).');
    }
    if (!isValidEmail(email)) {
        throw new Error('Invalid BOOTSTRAP_ADMIN_EMAIL.');
    }
    if (!isStrongPassword(password)) {
        throw new Error('Invalid BOOTSTRAP_ADMIN_PASSWORD (min 12 chars, uppercase, lowercase, number, symbol).');
    }

    const [byUsername, byEmail] = await Promise.all([
        prisma.user.findUnique({ where: { username }, select: { id: true, username: true, email: true } }),
        prisma.user.findUnique({ where: { email }, select: { id: true, username: true, email: true } }),
    ]);

    if (byUsername && byEmail && byUsername.id !== byEmail.id) {
        throw new Error('Conflict: username and email belong to different users. Resolve manually before bootstrap.');
    }

    const targetUser = byUsername || byEmail || null;
    const passwordHash = await bcrypt.hash(password, 12);
    const { rawToken, tokenHash } = generateEmailVerificationToken();
    const tokenExpiresAt = new Date(Date.now() + EMAIL_VERIFICATION_TTL_MS);
    const baseUrl = String(process.env.APP_BASE_URL || 'http://localhost:3000').trim();

    if (!targetUser) {
        const created = await prisma.user.create({
            data: {
                username,
                email,
                password: passwordHash,
                role: 'ADMIN',
                isEmailVerified: true,
                emailVerificationTokenHash: null,
                emailVerificationTokenExpiresAt: null,
                emailVerificationSentAt: new Date(),
            },
            select: { id: true, username: true, email: true, role: true, createdAt: true },
        });

        const verificationUrl = buildVerificationUrl(baseUrl, rawToken);
        try {
            // Send email with 5 second timeout to prevent hanging
            const emailPromise = sendVerificationEmail({
                toEmail: created.email,
                username: created.username,
                verificationUrl,
            });

            const timeoutPromise = new Promise((resolve) => {
                setTimeout(() => resolve({ timeout: true }), 5000);
            });

            const result = await Promise.race([emailPromise, timeoutPromise]);

            if (result && result.timeout) {
                console.warn(`⚠️  Admin created but email sending timed out`);
                console.log({ id: created.id, username: created.username, email: created.email, role: created.role, createdAt: created.createdAt });
            } else {
                console.log('✅ Admin bootstrap created.');
                console.log({ id: created.id, username: created.username, email: created.email, role: created.role, createdAt: created.createdAt });
                console.log(`📧 Verification email sent to ${created.email}`);
            }
        } catch (emailError) {
            console.warn(`⚠️  Admin created but email sending failed: ${emailError.message}`);
            console.log({ id: created.id, username: created.username, email: created.email, role: created.role, createdAt: created.createdAt });
        }
        return;
    }

    const updated = await prisma.user.update({
        where: { id: targetUser.id },
        data: {
            username,
            email,
            password: passwordHash,
            role: 'ADMIN',
            isEmailVerified: true,
            emailVerificationTokenHash: null,
            emailVerificationTokenExpiresAt: null,
            emailVerificationSentAt: new Date(),
        },
        select: { id: true, username: true, email: true, role: true, updatedAt: true },
    });

    const verificationUrl = buildVerificationUrl(baseUrl, rawToken);
    try {
        // Send email with 5 second timeout to prevent hanging
        const emailPromise = sendVerificationEmail({
            toEmail: updated.email,
            username: updated.username,
            verificationUrl,
        });

        const timeoutPromise = new Promise((resolve) => {
            setTimeout(() => resolve({ timeout: true }), 5000);
        });

        const result = await Promise.race([emailPromise, timeoutPromise]);

        if (result && result.timeout) {
            console.warn(`⚠️  Admin updated but email sending timed out`);
            console.log({ id: updated.id, username: updated.username, email: updated.email, role: updated.role, updatedAt: updated.updatedAt });
        } else {
            console.log('✅ Admin bootstrap updated existing user.');
            console.log({ id: updated.id, username: updated.username, email: updated.email, role: updated.role, updatedAt: updated.updatedAt });
            console.log(`📧 Verification email sent to ${updated.email}`);
        }
    } catch (emailError) {
        console.warn(`⚠️  Admin updated but email sending failed: ${emailError.message}`);
        console.log({ id: updated.id, username: updated.username, email: updated.email, role: updated.role, updatedAt: updated.updatedAt });
    }
}

const timeoutPromise = (ms) => new Promise((resolve) => {
    const timer = setTimeout(() => {
        resolve('TIMEOUT');
    }, ms);
    if (typeof timer.unref === 'function') {
        timer.unref();
    }
});

main()
    .then(async() => {
        await prisma.$disconnect();
        process.exit(0);
    })
    .catch(async(error) => {
        console.error('❌ bootstrap-admin error:', error && error.message ? error.message : String(error));
        await prisma.$disconnect();
        process.exit(1);
    });

// Force exit after 30 seconds to prevent hanging
setTimeout(() => {
    console.log('⚠️  Bootstrap timeout: forcing exit');
    process.exit(0);
}, 30000);