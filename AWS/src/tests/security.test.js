jest.mock('../db/client', () => ({
    user: {
        findUnique: jest.fn(),
    },
}));

const prisma = require('../db/client');
const { requireLogin, requireAdmin } = require('../middleware/auth');

function createMockRes() {
    return {
        statusCode: 200,
        body: null,
        status(code) {
            this.statusCode = code;
            return this;
        },
        json(payload) {
            this.body = payload;
            return this;
        },
    };
}

describe('security middleware', () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    describe('requireLogin', () => {
        test('returns 401 when session is missing', () => {
            const req = {};
            const res = createMockRes();
            const next = jest.fn();

            requireLogin(req, res, next);

            expect(next).not.toHaveBeenCalled();
            expect(res.statusCode).toBe(401);
            expect(res.body).toEqual({ error: 'Authentication required' });
        });

        test('calls next when user is authenticated', () => {
            const req = { session: { userId: 'abc123' } };
            const res = createMockRes();
            const next = jest.fn();

            requireLogin(req, res, next);

            expect(next).toHaveBeenCalledTimes(1);
            expect(res.statusCode).toBe(200);
            expect(res.body).toBeNull();
        });
    });

    describe('requireAdmin', () => {
        test('returns 401 when not authenticated', async() => {
            const req = { session: null };
            const res = createMockRes();
            const next = jest.fn();

            await requireAdmin(req, res, next);

            expect(next).not.toHaveBeenCalled();
            expect(res.statusCode).toBe(401);
            expect(res.body).toEqual({ error: 'Authentication required' });
        });

        test('returns 403 for non-admin users', async() => {
            const req = { session: { userId: 'abc123', role: 'user' } };
            const res = createMockRes();
            const next = jest.fn();
            prisma.user.findUnique.mockResolvedValue({ role: 'USER' });

            await requireAdmin(req, res, next);

            expect(next).not.toHaveBeenCalled();
            expect(res.statusCode).toBe(403);
            expect(res.body).toEqual({ error: 'Admin access required' });
        });

        test('calls next for admin users', async() => {
            const req = { session: { userId: 'admin123', role: 'admin' } };
            const res = createMockRes();
            const next = jest.fn();
            prisma.user.findUnique.mockResolvedValue({ role: 'ADMIN' });

            await requireAdmin(req, res, next);

            expect(next).toHaveBeenCalledTimes(1);
            expect(res.statusCode).toBe(200);
            expect(res.body).toBeNull();
        });

        test('returns 401 if session user no longer exists', async() => {
            const req = { session: { userId: 'deleted-user', role: 'ADMIN' } };
            const res = createMockRes();
            const next = jest.fn();
            prisma.user.findUnique.mockResolvedValue(null);

            await requireAdmin(req, res, next);

            expect(next).not.toHaveBeenCalled();
            expect(res.statusCode).toBe(401);
            expect(res.body).toEqual({ error: 'Authentication required' });
        });
    });
});