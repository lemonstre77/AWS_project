const prisma = require('./client');

async function initDb() {
    await prisma.$connect();
    return prisma;
}

async function closeDb() {
    await prisma.$disconnect();
}

module.exports = {
    initDb,
    closeDb,
};