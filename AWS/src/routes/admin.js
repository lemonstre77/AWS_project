const express = require('express');
const csrf = require('csurf');
const prisma = require('../db/client');
const { requireAdmin } = require('../middleware/auth');
const { auditEvent } = require('../utils/audit');
const { validate, schemas } = require('../middleware/validators');

const router = express.Router();
const csrfProtection = csrf({ cookie: false });
const objectIdRegex = /^[a-f\d]{24}$/i;

// Permissions autorisées par le schéma Prisma
const allowedPermissions = new Set(['CREATE', 'EDIT', 'DELETE', 'ADMIN']);
// Rôles autorisés par le schéma Prisma
const allowedRoles = new Set(['GUEST', 'USER', 'MODERATOR', 'ADMIN']);

function normalizeUpper(value) {
    return String(value || '').trim().toUpperCase();
}

// Liste des utilisateurs + droits (route admin uniquement)
router.get('/users', requireAdmin, async(req, res) => {
    try {
        auditEvent(req, 'admin.users_list_accessed', {});

        const users = await prisma.user.findMany({
            orderBy: { createdAt: 'asc' },
            select: {
                id: true,
                username: true,
                email: true,
                role: true,
                createdAt: true,
                permissions: {
                    select: {
                        permission: true,
                        grantedAt: true,
                    },
                },
            },
        });

        return res.json({ users });
    } catch (error) {
        auditEvent(req, 'admin.users_list_error', { message: String(error && error.message ? error.message : error) });
        return res.status(500).json({ error: 'Unable to list users' });
    }
});

// Donner une permission (CREATE/EDIT/DELETE/ADMIN) à un utilisateur
router.post('/users/:id/permissions/grant', requireAdmin, csrfProtection, validate({ params: schemas.idParam, body: schemas.adminPermissionBody }), async(req, res) => {
    try {
        const targetUserId = String(req.params.id || '').trim();
        const permission = normalizeUpper(req.body && req.body.permission);

        if (!objectIdRegex.test(targetUserId)) {
            auditEvent(req, 'admin.permission_grant_rejected', { reason: 'invalid_user_id', targetUserId });
            return res.status(400).json({ error: 'Invalid user id format' });
        }
        if (!allowedPermissions.has(permission)) {
            auditEvent(req, 'admin.permission_grant_rejected', { reason: 'invalid_permission', permission });
            return res.status(400).json({ error: 'Invalid permission value' });
        }

        const targetUser = await prisma.user.findUnique({
            where: { id: targetUserId },
            select: { id: true },
        });
        if (!targetUser) {
            auditEvent(req, 'admin.permission_grant_rejected', { reason: 'target_user_not_found', targetUserId, permission });
            return res.status(404).json({ error: 'User not found' });
        }

        const existing = await prisma.userPermission.findFirst({
            where: {
                userId: targetUserId,
                permission,
            },
            select: { id: true },
        });

        if (!existing) {
            await prisma.userPermission.create({
                data: {
                    userId: targetUserId,
                    permission,
                },
            });
        }

        auditEvent(req, 'admin.permission_grant_success', {
            targetUserId,
            permission,
            alreadyGranted: Boolean(existing),
        });

        return res.json({ message: 'Permission granted', userId: targetUserId, permission });
    } catch (error) {
        if (error && error.code === 'P2002') {
            auditEvent(req, 'admin.permission_grant_success', { reason: 'already_granted' });
            return res.json({ message: 'Permission already granted' });
        }
        auditEvent(req, 'admin.permission_grant_error', { message: String(error && error.message ? error.message : error) });
        return res.status(500).json({ error: 'Unable to grant permission' });
    }
});

// Retirer une permission à un utilisateur
router.post('/users/:id/permissions/revoke', requireAdmin, csrfProtection, validate({ params: schemas.idParam, body: schemas.adminPermissionBody }), async(req, res) => {
    try {
        const targetUserId = String(req.params.id || '').trim();
        const permission = normalizeUpper(req.body && req.body.permission);

        if (!objectIdRegex.test(targetUserId)) {
            auditEvent(req, 'admin.permission_revoke_rejected', { reason: 'invalid_user_id', targetUserId });
            return res.status(400).json({ error: 'Invalid user id format' });
        }
        if (!allowedPermissions.has(permission)) {
            auditEvent(req, 'admin.permission_revoke_rejected', { reason: 'invalid_permission', permission });
            return res.status(400).json({ error: 'Invalid permission value' });
        }

        const deleted = await prisma.userPermission.deleteMany({
            where: {
                userId: targetUserId,
                permission,
            },
        });

        if (deleted.count === 0) {
            auditEvent(req, 'admin.permission_revoke_rejected', { reason: 'permission_not_found', targetUserId, permission });
            return res.status(404).json({ error: 'Permission not found for this user' });
        }

        auditEvent(req, 'admin.permission_revoke_success', { targetUserId, permission });

        return res.json({ message: 'Permission revoked', userId: targetUserId, permission });
    } catch (error) {
        auditEvent(req, 'admin.permission_revoke_error', { message: String(error && error.message ? error.message : error) });
        return res.status(500).json({ error: 'Unable to revoke permission' });
    }
});

// Changer le rôle d'un utilisateur (GUEST/USER/MODERATOR/ADMIN)
router.post('/users/:id/role', requireAdmin, csrfProtection, validate({ params: schemas.idParam, body: schemas.adminRoleBody }), async(req, res) => {
    try {
        const targetUserId = String(req.params.id || '').trim();
        const role = normalizeUpper(req.body && req.body.role);

        if (!objectIdRegex.test(targetUserId)) {
            auditEvent(req, 'admin.role_update_rejected', { reason: 'invalid_user_id', targetUserId });
            return res.status(400).json({ error: 'Invalid user id format' });
        }
        if (!allowedRoles.has(role)) {
            auditEvent(req, 'admin.role_update_rejected', { reason: 'invalid_role', role });
            return res.status(400).json({ error: 'Invalid role value' });
        }

        const updated = await prisma.user.update({
            where: { id: targetUserId },
            data: { role },
            select: {
                id: true,
                username: true,
                role: true,
            },
        });

        auditEvent(req, 'admin.role_update_success', {
            targetUserId,
            role: updated.role,
            username: updated.username,
        });

        return res.json({ message: 'Role updated', user: updated });
    } catch (error) {
        if (error && error.code === 'P2025') {
            auditEvent(req, 'admin.role_update_rejected', { reason: 'target_user_not_found', targetUserId: String(req.params.id || '').trim() });
            return res.status(404).json({ error: 'User not found' });
        }
        auditEvent(req, 'admin.role_update_error', { message: String(error && error.message ? error.message : error) });
        return res.status(500).json({ error: 'Unable to update role' });
    }
});

// Supprimer un utilisateur
router.post('/users/:id/delete', requireAdmin, csrfProtection, validate({ params: schemas.idParam }), async(req, res) => {
    try {
        const targetUserId = String(req.params.id || '').trim();
        const actorUserId = String((req.session && req.session.userId) || '').trim();

        if (!objectIdRegex.test(targetUserId)) {
            auditEvent(req, 'admin.user_delete_rejected', { reason: 'invalid_user_id', targetUserId });
            return res.status(400).json({ error: 'Invalid user id format' });
        }

        if (targetUserId === actorUserId) {
            auditEvent(req, 'admin.user_delete_rejected', { reason: 'self_delete_blocked', targetUserId });
            return res.status(400).json({ error: 'You cannot delete your own account from admin panel' });
        }

        const targetUser = await prisma.user.findUnique({
            where: { id: targetUserId },
            select: {
                id: true,
                username: true,
                role: true,
            },
        });

        if (!targetUser) {
            auditEvent(req, 'admin.user_delete_rejected', { reason: 'target_user_not_found', targetUserId });
            return res.status(404).json({ error: 'User not found' });
        }

        if (String(targetUser.role || '').toUpperCase() === 'ADMIN') {
            const adminCount = await prisma.user.count({
                where: { role: 'ADMIN' },
            });
            if (adminCount <= 1) {
                auditEvent(req, 'admin.user_delete_rejected', { reason: 'last_admin_blocked', targetUserId });
                return res.status(400).json({ error: 'Cannot delete the last admin account' });
            }
        }

        await prisma.user.delete({
            where: { id: targetUserId },
        });

        auditEvent(req, 'admin.user_delete_success', {
            targetUserId,
            username: targetUser.username,
            role: targetUser.role,
        });

        return res.json({ message: 'User deleted', userId: targetUserId });
    } catch (error) {
        if (error && error.code === 'P2025') {
            auditEvent(req, 'admin.user_delete_rejected', { reason: 'target_user_not_found', targetUserId: String(req.params.id || '').trim() });
            return res.status(404).json({ error: 'User not found' });
        }
        auditEvent(req, 'admin.user_delete_error', { message: String(error && error.message ? error.message : error) });
        return res.status(500).json({ error: 'Unable to delete user' });
    }
});

module.exports = router;