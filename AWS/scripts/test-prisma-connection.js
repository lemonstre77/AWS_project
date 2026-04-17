require('dotenv').config();
const { PrismaClient } = require('@prisma/client');

const prisma = new PrismaClient();

async function testConnection() {
    console.log('[TEST] Testing Prisma connection...');
    console.log('[TEST] DATABASE_URL:', process.env.DATABASE_URL ? 'SET' : 'NOT SET');

    try {
        console.log('[TEST] Attempting to query users collection...');
        const count = await prisma.user.count();
        console.log('[TEST] ✅ Connection successful!');
        console.log('[TEST] Current user count:', count);
    } catch (error) {
        console.error('[TEST] ❌ Connection failed:', error && error.message ? error.message : String(error));
    } finally {
        await prisma.$disconnect();
        console.log('[TEST] Disconnected');
    }
}

testConnection();

// Force exit after 15 seconds
setTimeout(() => {
    console.log('[TEST] Forcing exit after timeout');
    process.exit(1);
}, 15000);