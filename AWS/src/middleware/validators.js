const { z } = require('zod');

const objectIdRegex = /^[a-f\d]{24}$/i;
const usernameRegex = /^(?=.{3,30}$)[a-zA-Z0-9 _-]+$/;
const passwordPolicyRegex = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z\d]).{12,}$/;

const objectIdSchema = z
    .string()
    .trim()
    .regex(objectIdRegex, 'Invalid ObjectId format');

const csrfFieldSchema = z.string().optional();

function preprocessNumber(value) {
    if (typeof value === 'string') {
        const trimmed = value.trim();
        if (trimmed === '') {
            return Number.NaN;
        }
        return Number(trimmed);
    }
    return value;
}

const boundedNumberSchema = (min, max) => z.preprocess(
    preprocessNumber,
    z.number().finite().min(min).max(max),
);

const boundedIntegerSchema = (min) => z.preprocess(
    preprocessNumber,
    z.number().finite().int().min(min),
);

const schemas = {
    idParam: z.object({
        id: objectIdSchema,
    }).strict(),

    signupBody: z.object({
        username: z.string().trim().regex(usernameRegex, 'Invalid username format').optional(),
        nom: z.string().trim().regex(usernameRegex, 'Invalid username format').optional(),
        email: z.string().trim().email('Invalid email format'),
        password: z.string().regex(passwordPolicyRegex, 'Invalid password policy').optional(),
        mdp: z.string().regex(passwordPolicyRegex, 'Invalid password policy').optional(),
        _csrf: csrfFieldSchema,
    }).strict().superRefine((data, ctx) => {
        if (!data.username && !data.nom) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: ['username'],
                message: 'username or nom is required',
            });
        }

        if (!data.password && !data.mdp) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: ['password'],
                message: 'password or mdp is required',
            });
        }
    }),

    loginBody: z.object({
        username: z.string().trim().min(1, 'Missing username'),
        password: z.string().min(1, 'Missing password'),
        _csrf: csrfFieldSchema,
    }).strict(),

    postitCreateBody: z.object({
        text: z.string(),
        x: boundedNumberSchema(0, 10000),
        y: boundedNumberSchema(0, 10000),
        zIndex: boundedIntegerSchema(0),
        title: z.string().optional(),
        color: z.enum(['yellow', 'blue', 'pink', 'green']).optional(),
        _csrf: csrfFieldSchema,
    }).strict(),

    postitUpdateBody: z.object({
        text: z.string(),
        title: z.string().optional(),
        color: z.enum(['yellow', 'blue', 'pink', 'green']).optional(),
        x: boundedNumberSchema(0, 10000).optional(),
        y: boundedNumberSchema(0, 10000).optional(),
        zIndex: boundedIntegerSchema(0).optional(),
        _csrf: csrfFieldSchema,
    }).strict(),

    postitDeleteBody: z.object({
        id: objectIdSchema,
        _csrf: csrfFieldSchema,
    }).strict(),

    adminPermissionBody: z.object({
        permission: z.enum(['CREATE', 'EDIT', 'DELETE', 'ADMIN']),
        _csrf: csrfFieldSchema,
    }).strict(),

    adminRoleBody: z.object({
        role: z.enum(['GUEST', 'USER', 'MODERATOR', 'ADMIN']),
        _csrf: csrfFieldSchema,
    }).strict(),
};

function validate({ body, params, query } = {}) {
    return (req, res, next) => {
        try {
            if (body) {
                req.body = body.parse(req.body || {});
            }
            if (params) {
                req.params = params.parse(req.params || {});
            }
            if (query) {
                req.query = query.parse(req.query || {});
            }
            return next();
        } catch (error) {
            if (error && Array.isArray(error.issues)) {
                return res.status(400).json({
                    error: 'Invalid request payload',
                    details: error.issues.map((issue) => ({
                        path: Array.isArray(issue.path) ? issue.path.join('.') : String(issue.path || ''),
                        message: String(issue.message || 'Invalid value'),
                    })),
                });
            }
            return res.status(400).json({ error: 'Invalid request payload' });
        }
    };
}

module.exports = {
    validate,
    schemas,
    objectIdSchema,
};