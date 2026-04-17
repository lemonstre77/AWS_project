require('dotenv').config();
const { PrismaClient } = require('@prisma/client');

const prisma = new PrismaClient();

async function verifyAdmin() {
    try {
        console.log('[VERIFY] Starting admin verification...');

        const admin = await prisma.user.findUnique({
            where: { username: 'admin' },
            select: { id: true, username: true, email: true, isEmailVerified: true }
        });

        if (!admin) {
            console.error('❌ Admin user not found');
            process.exit(1);
        }

        console.log('[VERIFY] Found admin:', admin);

        const updated = await prisma.user.update({
            where: { id: admin.id },
            data: {
                isEmailVerified: true,
                emailVerificationTokenHash: null,
                emailVerificationTokenExpiresAt: null,
            },
            select: { id: true, username: true, email: true, isEmailVerified: true }
        });

        console.log('✅ Admin verified successfully!');
        console.log({ id: updated.id, username: updated.username, email: updated.email, isEmailVerified: updated.isEmailVerified });
    } catch (error) {
        console.error('❌ Error:', error && error.message ? error.message : String(error));
        process.exit(1);
    } finally {
        await prisma.$disconnect();
    }
}

verifyAdmin();

setTimeout(() => {
    console.log('[VERIFY] Exiting...');
    process.exit(0);
}, 5000);