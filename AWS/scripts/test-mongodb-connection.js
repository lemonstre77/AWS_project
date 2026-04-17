require('dotenv').config();
const { MongoClient } = require('mongodb');

async function testMongoDB() {
    console.log('[MONGO] Testing MongoDB connection...');
    const dbUrl = process.env.DATABASE_URL;
    console.log('[MONGO] URL prefix:', dbUrl ? dbUrl.substring(0, 20) + '...' : 'NOT SET');

    const client = new MongoClient(dbUrl, {
        serverSelectionTimeoutMS: 5000,
        socketTimeoutMS: 5000,
    });

    try {
        console.log('[MONGO] Connecting...');
        await client.connect();
        console.log('[MONGO] ✅ Connected!');

        const db = client.db();
        const collections = await db.listCollections().toArray();
        console.log('[MONGO] Collections:', collections.map(c => c.name).join(', '));

        const userCount = await db.collection('User').countDocuments();
        console.log('[MONGO] User documents:', userCount);

    } catch (error) {
        console.error('[MONGO] ❌ Error:', error && error.message ? error.message : String(error));
    } finally {
        await client.close();
        console.log('[MONGO] Disconnected');
    }
}

testMongoDB();

// Force exit after 15 seconds
setTimeout(() => {
    console.log('[MONGO] Forcing exit');
    process.exit(0);
}, 15000);