require('dotenv').config();
const { PrismaClient } = require('@prisma/client');

const prisma = new PrismaClient();

async function checkAdmin() {
    try {
        const admin = await prisma.user.findUnique({
            where: { username: 'admin' },
            select: {
                id: true,
                username: true,
                email: true,
                isEmailVerified: true,
                role: true
            }
        });

        console.log('Admin Status:');
        console.log(JSON.stringify(admin, null, 2));

        if (!admin) {
            console.log('❌ Admin not found');
        } else if (admin.isEmailVerified) {
            console.log('✅ Admin email is VERIFIED - can login');
        } else {
            console.log('❌ Admin email is NOT verified - needs verification');
            console.log('\nFixing now...');

            const fixed = await prisma.user.update({
                where: { id: admin.id },
                data: {
                    isEmailVerified: true,
                    emailVerificationTokenHash: null,
                    emailVerificationTokenExpiresAt: null,
                },
                select: { isEmailVerified: true }
            });

            console.log('✅ FIXED! Admin email is now verified');
        }
    } catch (error) {
        console.error('Error:', error && error.message ? error.message : error);
    } finally {
        await prisma.$disconnect();
        process.exit(0);
    }
}

checkAdmin();