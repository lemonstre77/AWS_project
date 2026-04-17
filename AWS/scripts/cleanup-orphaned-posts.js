require('dotenv').config();
const { PrismaClient } = require('@prisma/client');

const prisma = new PrismaClient();

async function cleanupOrphanedPosts() {
    try {
        console.log('[CLEANUP] Scanning for posts without authors...');

        // Find posts with invalid authorId
        const allPosts = await prisma.postIt.findMany({
            select: { id: true, authorId: true, text: true }
        });

        console.log(`[CLEANUP] Total posts: ${allPosts.length}`);

        let orphanedCount = 0;
        const orphanedIds = [];

        for (const post of allPosts) {
            const author = await prisma.user.findUnique({
                where: { id: post.authorId },
                select: { id: true }
            });

            if (!author) {
                orphanedCount++;
                orphanedIds.push(post.id);
                console.log(`[CLEANUP] Found orphaned post: ${post.id}`);
            }
        }

        if (orphanedIds.length === 0) {
            console.log('✅ No orphaned posts found. Database is clean!');
            process.exit(0);
        }

        console.log(`\n[CLEANUP] Found ${orphanedCount} orphaned posts. Deleting...`);

        // Delete orphaned posts
        const deleted = await prisma.postIt.deleteMany({
            where: {
                id: { in: orphanedIds }
            }
        });

        console.log(`✅ Deleted ${deleted.count} orphaned posts`);

    } catch (error) {
        console.error('❌ Error:', error && error.message ? error.message : String(error));
        process.exit(1);
    } finally {
        await prisma.$disconnect();
    }
}

cleanupOrphanedPosts();

setTimeout(() => {
    process.exit(0);
}, 10000);