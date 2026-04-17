const { PrismaClient } = require('@prisma/client');
const bcrypt = require('bcryptjs'); // Ajoute cet import

const prisma = new PrismaClient();

async function main() {
    console.log('🧹 Reset database...');

    // Nettoyage
    await prisma.userPermission.deleteMany();
    await prisma.postIt.deleteMany();
    await prisma.board.deleteMany();
    await prisma.user.deleteMany();

    console.log('✅ Database cleared.');

    // Création de l'admin avec mot de passe hashé
    const hashedPassword = await bcrypt.hash("admin", 12);

    const admin = await prisma.user.create({
      data: {
        username: "Radmin",
        email: "admin@postits.com",
        password: hashedPassword,
        role: "ADMIN",
      }
    });

    console.log('👤 Admin created:', admin.username);

    const [users, boards, postits, permissions] = await Promise.all([
        prisma.user.count(),
        prisma.board.count(),
        prisma.postIt.count(),
        prisma.userPermission.count(),
    ]);

    console.log('📊 Database stats:', { users, boards, postits, permissions });
}

main()
    .then(async() => {
        await prisma.$disconnect();
    })
    .catch(async(e) => {
        console.error('❌ Seeding error:', e);
        await prisma.$disconnect();
        process.exit(1);
    });