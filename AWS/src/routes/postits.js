const express = require('express');
const csrf = require('csurf');
const prisma = require('../db/client');
const { requireLogin } = require('../middleware/auth');
const { validate, schemas } = require('../middleware/validators');
const { auditEvent } = require('../utils/audit');
const { logger, requestMeta } = require('../utils/logger');
const { sanitizePostitText } = require('../utils/sanitize');

const router = express.Router();
const csrfProtection = csrf({ cookie: false });
const objectIdRegex = /^[a-f\d]{24}$/i;

// Rôles considérés comme administrateurs fonctionnels pour la modération globale
const elevatedRoles = new Set(['ADMIN', 'MODERATOR']);

function isAjaxRequest(req) {
    const requestedWith = String(req.get('x-requested-with') || '').toLowerCase();
    const acceptHeader = String(req.get('accept') || '').toLowerCase();
    return requestedWith === 'xmlhttprequest' || acceptHeader.includes('application/json');
}

function sendSuccess(req, res, statusCode, payload) {
    if (isAjaxRequest(req)) {
        return res.status(statusCode).json(payload);
    }
    return res.redirect('/');
}

function emitPostitEvent(req, eventName, payload) {
    const io = req.app.get('io');
    if (!io) {
        console.warn('[Events] Socket.io not initialized');
        return;
    }

    const boardId = payload && payload.boardId ? String(payload.boardId).trim() : '';
    if (boardId) {
        const roomName = `board:${boardId}`;
        console.log('[Events] Emitting to room:', { event: eventName, room: roomName, noteId: payload.id });
        io.to(roomName).emit(eventName, payload);
        return;
    }

    console.log('[Events] Broadcasting event globally:', { event: eventName, noteId: payload.id });
    io.emit(eventName, payload);
}

// Récupère le profil d'accès réel depuis la base (rôle + permissions granulaires)
async function loadAccessProfile(userId) {
    const user = await prisma.user.findUnique({
        where: { id: userId },
        select: {
            role: true,
            permissions: {
                select: {
                    permission: true,
                },
            },
        },
    });

    if (!user) {
        return null;
    }

    return {
        role: String(user.role || '').toUpperCase(),
        permissionSet: new Set(user.permissions.map((item) => String(item.permission || '').toUpperCase())),
    };
}

// Vérifie si le profil dispose d'une permission donnée
function hasPermission(profile, permissionName) {
    if (!profile) {
        return false;
    }
    return profile.permissionSet.has(String(permissionName || '').toUpperCase());
}

// Règle métier CREATE: rôles élevés ou permission CREATE
function canCreatePostit(profile) {
    if (!profile) return false;
    const role = profile.role.toUpperCase();
    return role === 'ADMIN' || role === 'USER';
}

// Règle métier EDIT: propriétaire, rôles élevés, ou permission EDIT
function canEditPostit(profile, isOwner) {
    if (!profile) return false;
    const role = profile.role.toUpperCase();
    if (role === 'ADMIN') return true; // L'Admin peut tout éditer
    return isOwner && role === 'USER';
}

// Règle métier DELETE: propriétaire, rôles élevés, ou permission DELETE
function canDeletePostit(profile, isOwner) {
    if (!profile) return false;
    const role = profile.role.toUpperCase();
    if (role === 'ADMIN') return true; // L'Admin peut tout supprimer
    return isOwner && role === 'USER';
}

// Liste des post-its (lecture seule, autorisé pour GUEST)
router.get('/liste', async(req, res) => {
    try {
        res.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
        res.set('Pragma', 'no-cache');
        res.set('Expires', '0');
        res.set('Surrogate-Control', 'no-store');

        const role = (req.session && req.session.role) ? String(req.session.role).toUpperCase() : 'GUEST';
        const userId = (req.session && req.session.userId) ? String(req.session.userId) : null;
        const username = (req.session && req.session.username) ? String(req.session.username) : null;
        const requestedBoardId = String((req.query && req.query.boardId) || '').trim();

        if (requestedBoardId && !objectIdRegex.test(requestedBoardId)) {
            return res.status(400).json({ error: 'Invalid board id format' });
        }

        auditEvent(req, 'postit.list_accessed', { role, userId, username });

        const postits = await prisma.postIt.findMany({
            where: requestedBoardId ? { boardId: requestedBoardId } : undefined,
            orderBy: [{ zIndex: 'asc' }, { createdAt: 'asc' }],
            include: {
                author: {
                    select: {
                        id: true,
                        username: true,
                    },
                },
            },
        });

        let boardId = postits.length > 0 ? String(postits[0].boardId) : null;

        if (!boardId && userId && objectIdRegex.test(userId)) {
            let defaultBoard = await prisma.board.findFirst({
                where: {
                    ownerId: userId,
                    name: 'Default Board',
                },
                select: { id: true },
            });

            if (!defaultBoard) {
                defaultBoard = await prisma.board.create({
                    data: {
                        name: 'Default Board',
                        description: 'Board par défaut auto-créé',
                        ownerId: userId,
                        isPublic: true,
                    },
                    select: { id: true },
                });
            }

            boardId = defaultBoard.id;
        }

        return res.json({
            boardId,
            postits: postits.map((item) => ({
                title: item.title,
                id: item.id,
                boardId: item.boardId,
                text: item.text,
                color: item.color,
                boardId: item.boardId,
                x: item.x,
                y: item.y,
                zIndex: item.zIndex,
                createdAt: item.createdAt,
                author: item.author,
            })),
        });
    } catch (error) {
        auditEvent(req, 'postit.list_error', { message: String(error && error.message ? error.message : error) });
        return res.status(500).json({ error: 'Unable to fetch post-it list' });
    }
});

// Créer un nouveau post-it (authentification requise)
router.post('/ajouter', requireLogin, csrfProtection, validate({ body: schemas.postitCreateBody }), async(req, res) => {
    try {
        const { text, title, x, y, zIndex, color, boardId } = req.body;
        const sessionUserId = String(req.session.userId || '').trim();
        const requestedBoardId = String(boardId || '').trim();
        const sanitizedText = sanitizePostitText(text);
        const sanitizedTitle = title ? sanitizePostitText(String(title).trim()) : '';
        const parsedX = typeof x === 'string' ? Number(x) : x;
        const parsedY = typeof y === 'string' ? Number(y) : y;
        const parsedZIndex = typeof zIndex === 'string' ? Number(zIndex) : zIndex;

        if (!objectIdRegex.test(sessionUserId)) {
            auditEvent(req, 'postit.create_rejected', { reason: 'invalid_session_user_id' });
            return res.status(401).json({ error: 'Invalid session user id. Please login again.' });
        }

        // Vérifie les droits de création selon les permissions/rôles Prisma
        const profile = await loadAccessProfile(sessionUserId);
        if (!profile) {
            auditEvent(req, 'postit.create_rejected', { reason: 'user_not_found', userId: sessionUserId });
            return res.status(401).json({ error: 'User not found. Please login again.' });
        }
        if (!canCreatePostit(profile)) {
            auditEvent(req, 'postit.create_rejected', { reason: 'forbidden', userId: sessionUserId, role: profile.role });
            return res.status(403).json({ error: 'Not allowed to create post-it' });
        }

        // Validation des paramètres
        if (typeof text !== 'string' || sanitizedText.length === 0) {
            return res.status(400).json({ error: 'Text is required and must be non-empty' });
        }
        if (sanitizedText.length > 500) {
            return res.status(400).json({ error: 'Text must not exceed 500 characters' });
        }
        if (sanitizedTitle.length > 100) {
            return res.status(400).json({ error: 'Title must not exceed 100 characters' });
        }
        if (!Number.isFinite(parsedX) || parsedX < 0 || parsedX > 10000) {
            return res.status(400).json({ error: 'Invalid x coordinate' });
        }
        if (!Number.isFinite(parsedY) || parsedY < 0 || parsedY > 10000) {
            return res.status(400).json({ error: 'Invalid y coordinate' });
        }
        if (!Number.isFinite(parsedZIndex) || parsedZIndex < 0) {
            return res.status(400).json({ error: 'Invalid zIndex' });
        }
        if (!Number.isInteger(parsedZIndex)) {
            return res.status(400).json({ error: 'zIndex must be an integer' });
        }
        if (requestedBoardId && !objectIdRegex.test(requestedBoardId)) {
            return res.status(400).json({ error: 'Invalid board id format' });
        }

        const defaultBoardName = 'Default Board';
        let targetBoard = null;

        if (requestedBoardId) {
            targetBoard = await prisma.board.findUnique({
                where: { id: requestedBoardId },
                select: { id: true },
            });

            if (!targetBoard) {
                return res.status(404).json({ error: 'Board not found' });
            }
        } else {
            targetBoard = await prisma.board.findFirst({
                where: {
                    ownerId: sessionUserId,
                    name: defaultBoardName,
                },
                select: { id: true },
            });

            if (!targetBoard) {
                targetBoard = await prisma.board.create({
                    data: {
                        name: defaultBoardName,
                        description: 'Board par défaut auto-créé',
                        ownerId: sessionUserId,
                        isPublic: true,
                    },
                    select: { id: true },
                });
            }
        }

        // Créer le post-it avec l'authorId du utilisateur connecté
        const postit = await prisma.postIt.create({
            data: {
                title: sanitizedTitle,
                text: sanitizedText,
                x: parsedX,
                y: parsedY,
                zIndex: parsedZIndex,
                color: color || 'yellow',
                authorId: sessionUserId,
                boardId: targetBoard.id,
            },
            include: {
                author: {
                    select: {
                        id: true,
                        username: true,
                    },
                },
            },
        });

        auditEvent(req, 'postit.create_success', {
            postitId: postit.id,
            authorId: sessionUserId,
            boardId: targetBoard.id,
        });

        emitPostitEvent(req, 'postit:created', {
            boardId: targetBoard.id,
            id: postit.id,
            title: postit.title,
            text: postit.text,
            color: postit.color,
            x: postit.x,
            y: postit.y,
            zIndex: postit.zIndex,
            createdAt: postit.createdAt,
            author: postit.author,
        });

        return sendSuccess(req, res, 201, {
            title: postit.title,
            id: postit.id,
            text: postit.text,
            boardId: postit.boardId,
            x: postit.x,
            y: postit.y,
            zIndex: postit.zIndex,
            createdAt: postit.createdAt,
            author: postit.author,
        });
    } catch (error) {
        logger.error('Error creating post-it', {
            ...requestMeta(req),
            error: error && error.message ? error.message : String(error),
        });
        if (error && error.code === 'P2023') {
            auditEvent(req, 'postit.create_rejected', { reason: 'invalid_object_id' });
            return res.status(400).json({ error: 'Invalid ObjectId format in request/session' });
        }
        auditEvent(req, 'postit.create_error', { message: String(error && error.message ? error.message : error) });
        if (process.env.NODE_ENV !== 'production') {
            return res.status(500).json({ error: 'Unable to create post-it', detail: String(error && error.message ? error.message : error) });
        }
        return res.status(500).json({ error: 'Unable to create post-it' });
    }
});

async function deletePostitHandler(req, res) {
    try {
        const sessionUserId = String(req.session.userId || '').trim();
        const targetId = String((req.params && req.params.id) || (req.body && req.body.id) || '').trim();

        if (!objectIdRegex.test(sessionUserId)) {
            auditEvent(req, 'postit.delete_rejected', { reason: 'invalid_session_user_id' });
            return res.status(401).json({ error: 'Invalid session user id. Please login again.' });
        }
        if (!objectIdRegex.test(targetId)) {
            auditEvent(req, 'postit.delete_rejected', { reason: 'invalid_target_id', targetId });
            return res.status(400).json({ error: 'Invalid post-it id format' });
        }

        const postit = await prisma.postIt.findUnique({
            where: { id: targetId },
            select: { id: true, authorId: true, boardId: true },
        });

        if (!postit) {
            auditEvent(req, 'postit.delete_rejected', { reason: 'not_found', targetId });
            return res.status(404).json({ error: 'Post-it not found' });
        }

        // Charge le profil d'accès du demandeur
        const profile = await loadAccessProfile(sessionUserId);
        if (!profile) {
            auditEvent(req, 'postit.delete_rejected', { reason: 'user_not_found', userId: sessionUserId });
            return res.status(401).json({ error: 'User not found. Please login again.' });
        }

        const isOwner = String(postit.authorId) === String(sessionUserId);
        if (!canDeletePostit(profile, isOwner)) {
            auditEvent(req, 'postit.delete_rejected', { reason: 'forbidden', userId: sessionUserId, targetId });
            return res.status(403).json({ error: 'Not allowed to delete this post-it' });
        }

        await prisma.postIt.delete({
            where: { id: postit.id },
        });

        auditEvent(req, 'postit.delete_success', {
            postitId: postit.id,
            actorUserId: sessionUserId,
            ownerId: postit.authorId,
        });

        emitPostitEvent(req, 'postit:deleted', {
            boardId: postit.boardId,
            id: postit.id,
            boardId: postit.boardId,
        });

        return sendSuccess(req, res, 200, { message: 'Post-it deleted', id: postit.id });
    } catch (error) {
        if (error && error.code === 'P2023') {
            auditEvent(req, 'postit.delete_rejected', { reason: 'invalid_object_id' });
            return res.status(400).json({ error: 'Invalid ObjectId format in request/session' });
        }
        auditEvent(req, 'postit.delete_error', { message: String(error && error.message ? error.message : error) });
        if (process.env.NODE_ENV !== 'production') {
            return res.status(500).json({ error: 'Unable to delete post-it', detail: String(error && error.message ? error.message : error) });
        }
        return res.status(500).json({ error: 'Unable to delete post-it' });
    }
}

// Modifier le texte d'un post-it (propriétaire, admin/moderator, ou permission EDIT)
router.post('/modifier/:id', requireLogin, csrfProtection, async(req, res) => {
    try {
        const sessionUserId = String(req.session.userId || '').trim();
        const targetId = String((req.params && req.params.id) || '').trim();
        const { text, title, x, y, color, zIndex } = req.body;

        // 1. Validation des formats d'ID (Regex ObjectId)
        if (!objectIdRegex.test(sessionUserId)) {
            auditEvent(req, 'postit.update_rejected', { reason: 'invalid_session_user_id' });
            return res.status(401).json({ error: 'Invalid session user id. Please login again.' });
        }
        if (!objectIdRegex.test(targetId)) {
            auditEvent(req, 'postit.update_rejected', { reason: 'invalid_target_id', targetId });
            return res.status(400).json({ error: 'Invalid post-it id format' });
        }

        // 2. Validation du texte (uniquement s'il est présent dans la requête)
        let sanitizedText = undefined;
        if (text !== undefined) {
            sanitizedText = sanitizePostitText(String(text));
            if (sanitizedText.length === 0) {
                auditEvent(req, 'postit.update_rejected', { reason: 'empty_text', targetId });
                return res.status(400).json({ error: 'Text is required and must be non-empty' });
            }
            if (sanitizedText.length > 500) {
                auditEvent(req, 'postit.update_rejected', { reason: 'text_too_long', targetId });
                return res.status(400).json({ error: 'Text must not exceed 500 characters' });
            }
        }

        // 2b. Validation du titre (sanitisation et longueur)
        let sanitizedTitle = undefined;
        if (title !== undefined) {
            sanitizedTitle = sanitizePostitText(String(title).trim());
            if (sanitizedTitle.length > 100) {
                auditEvent(req, 'postit.update_rejected', { reason: 'title_too_long', targetId });
                return res.status(400).json({ error: 'Title must not exceed 100 characters' });
            }
        }

        // 3. Vérification de l'existence du Post-it
        const postit = await prisma.postIt.findUnique({
            where: { id: targetId },
            select: { id: true, authorId: true, boardId: true },
        });

        if (!postit) {
            auditEvent(req, 'postit.update_rejected', { reason: 'not_found', targetId });
            return res.status(404).json({ error: 'Post-it not found' });
        }

        // 4. Vérification des droits d'accès
        const profile = await loadAccessProfile(sessionUserId);
        if (!profile) {
            auditEvent(req, 'postit.update_rejected', { reason: 'user_not_found', userId: sessionUserId });
            return res.status(401).json({ error: 'User not found. Please login again.' });
        }

        const isOwner = String(postit.authorId) === String(sessionUserId);
        if (!canEditPostit(profile, isOwner)) {
            auditEvent(req, 'postit.update_rejected', { reason: 'forbidden', userId: sessionUserId, targetId });
            return res.status(403).json({ error: 'Not allowed to edit this post-it' });
        }

        // 5. Mise à jour en base de données
        const updated = await prisma.postIt.update({
            where: { id: postit.id },
            data: {
                // On n'injecte les champs que s'ils sont fournis (évite d'écraser par du vide)
                ...(sanitizedText !== undefined && { text: sanitizedText }),
                ...(sanitizedTitle !== undefined && { title: sanitizedTitle }),
                x: x !== undefined ? parseFloat(x) : undefined,
                y: y !== undefined ? parseFloat(y) : undefined,
                color: color !== undefined ? color : undefined,
                zIndex: zIndex !== undefined ? parseInt(zIndex, 10) : undefined,
            },
            include: {
                author: {
                    select: { id: true, username: true },
                },
            },
        });

        auditEvent(req, 'postit.update_success', {
            postitId: updated.id,
            actorUserId: sessionUserId,
            ownerId: postit.authorId,
        });

        emitPostitEvent(req, 'postit:updated', {
            boardId: postit.boardId,
            id: updated.id,
            title: updated.title,
            text: updated.text,
            color: updated.color,
            boardId: updated.boardId,
            x: updated.x,
            y: updated.y,
            zIndex: updated.zIndex,
            createdAt: updated.createdAt,
            author: updated.author,
        });

        return sendSuccess(req, res, 200, {
            message: 'Post-it updated',
            id: updated.id,
            title: updated.title,
            text: updated.text,
            boardId: updated.boardId,
            x: updated.x,
            y: updated.y,
            zIndex: updated.zIndex,
            createdAt: updated.createdAt,
            author: updated.author,
        });

    } catch (error) {
        if (error && error.code === 'P2023') {
            auditEvent(req, 'postit.update_rejected', { reason: 'invalid_object_id' });
            return res.status(400).json({ error: 'Invalid ObjectId format' });
        }

        logger.error('Error updating post-it', {
            ...requestMeta(req),
            error: error && error.message ? error.message : String(error),
        });

        auditEvent(req, 'postit.update_error', { message: String(error && error.message ? error.message : error) });

        return res.status(500).json({
            error: 'Unable to update post-it',
            detail: process.env.NODE_ENV !== 'production' ? String(error && error.message ? error.message : error) : undefined
        });
    }
});

router.post('/effacer/:id', requireLogin, csrfProtection, deletePostitHandler);
router.post('/effacer', requireLogin, csrfProtection, deletePostitHandler);


module.exports = router;