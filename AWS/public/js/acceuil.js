const logoutModal = document.getElementById('logoutModal');
const confirmLogoutBtn = document.getElementById('confirmLogout');
const cancelLogoutBtn = document.getElementById('cancelLogout');
let currentUser = 'Invité'; // Valeur par défaut
let currentUserId = null; // Pour stocker l'ID unique
const COLORS = ['yellow', 'blue', 'pink', 'green'];
const COLOR_MAP = {
    yellow: 'var(--note-yellow)',
    blue: 'var(--note-blue)',
    pink: 'var(--note-pink)',
    green: 'var(--note-green)'
};

// --- État de l'application ---
let isLoggedIn = false;
let currentUserRole = 'GUEST';
let highestZ = 10;
let notes = []; // On commence avec un tableau vide
let csrfToken = null;
let currentBoardId = null;
const canvas = document.getElementById('canvas');
let socket = null;
let reloadTimeout = null;

// --- Utilitaires ---
function fmtTime(d) { return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); }

function fmtDate(d) { return d.toLocaleDateString([], { month: 'short', day: 'numeric' }); }

function esc(s) {
    const d = document.createElement('div');
    d.textContent = s;
    return d.textContent;
}

// --- Popup Helper Functions ---
function showPopup(message, type = 'success', duration = 3000) {
    // type can be 'success', 'error', 'confirm'
    const popup = document.createElement('div');
    popup.className = `popup popup-${type}`;
    popup.textContent = message;
    popup.style.cssText = `
        position: fixed;
        top: 20px;
        right: 20px;
        padding: 15px 20px;
        background-color: ${type === 'success' ? '#4caf50' : type === 'error' ? '#f44336' : '#2196F3'};
        color: white;
        border-radius: 4px;
        box-shadow: 0 2px 8px rgba(0,0,0,0.2);
        z-index: 10000;
        font-size: 14px;
        max-width: 300px;
        word-wrap: break-word;
        animation: slideIn 0.3s ease-out;
    `;
    document.body.appendChild(popup);

    if (duration > 0) {
        setTimeout(() => popup.remove(), duration);
    }
    return popup;
}

function showDeleteConfirm(onConfirm) {
    const overlay = document.createElement('div');
    overlay.style.cssText = `
        position: fixed;
        top: 0;
        left: 0;
        width: 100%;
        height: 100%;
        background: rgba(0,0,0,0.5);
        display: flex;
        align-items: center;
        justify-content: center;
        z-index: 9999;
    `;

    const modal = document.createElement('div');
    modal.style.cssText = `
        background: white;
        padding: 30px;
        border-radius: 8px;
        box-shadow: 0 4px 16px rgba(0,0,0,0.3);
        text-align: center;
        min-width: 300px;
    `;

    // 1. Création du texte de la question
    const p = document.createElement('p');
    p.textContent = "Êtes-vous sûr de vouloir supprimer cette note ?";
    p.style.cssText = "margin: 0 0 20px 0; font-size: 16px; color: #333;";

    // 2. Création du conteneur de boutons
    const btnContainer = document.createElement('div');
    btnContainer.style.cssText = "display: flex; gap: 10px; justify-content: center;";

    // 3. Création du bouton Confirmer
    const confirmBtn = document.createElement('button');
    confirmBtn.textContent = "Oui, supprimer";
    confirmBtn.style.cssText = "padding: 8px 20px; background-color: #f44336; color: white; border: none; border-radius: 4px; cursor: pointer; font-size: 14px;";

    confirmBtn.addEventListener('click', () => {
        overlay.remove();
        onConfirm();
    });

    // 4. Création du bouton Annuler
    const cancelBtn = document.createElement('button');
    cancelBtn.textContent = "Annuler";
    cancelBtn.style.cssText = "padding: 8px 20px; background-color: #ccc; color: #333; border: none; border-radius: 4px; cursor: pointer; font-size: 14px;";

    cancelBtn.addEventListener('click', () => {
        overlay.remove();
    });

    // 5. Assemblage final
    btnContainer.append(confirmBtn, cancelBtn);
    modal.append(p, btnContainer);
    overlay.appendChild(modal);
    document.body.appendChild(overlay);

    // Fermeture au clic sur l'overlay
    overlay.addEventListener('click', (e) => {
        if (e.target === overlay) overlay.remove();
    });
}

const darkModeToggle = document.getElementById('darkModeToggle');

// 1. Vérifier si l'utilisateur avait déjà choisi le mode sombre auparavant
if (localStorage.getItem('theme') === 'dark') {
    document.body.classList.add('dark-mode');
    updateDarkModeUI(true);
}

// 2. Gérer le clic sur le bouton
if (darkModeToggle) {
    darkModeToggle.addEventListener('click', (e) => {
        e.stopPropagation(); // Empêche la fermeture du menu

        const isDark = document.body.classList.toggle('dark-mode');

        // Sauvegarder le choix dans le navigateur
        localStorage.setItem('theme', isDark ? 'dark' : 'light');

        updateDarkModeUI(isDark);
    });
}

// 3. Mettre à jour l'aspect visuel du switch (le petit bouton)
function updateDarkModeUI(isDark) {
    const dot = document.querySelector('.toggle-switch');
    if (dot) {
        dot.style.backgroundColor = isDark ? '#6c5ce7' : '#dfe6e9';
        // Tu peux aussi ajouter une petite bille qui bouge en CSS
    }
}

function buildNoteFromPayload(payload) {
    const author = payload && payload.author ? payload.author : null;
    const createdAt = payload && payload.createdAt ? new Date(payload.createdAt) : new Date();

    return {
        id: payload.id,
        title: payload.title || '',
        text: payload.text || '',
        author: author && author.username ? author.username : 'Inconnu',
        rot: Math.random() - 0.5,
        floatDelay: '0s',
        color: payload.color || 'yellow',
        x: Number(payload.x || 0),
        y: Number(payload.y || 0),
        zIndex: Number(payload.zIndex || 10),
        ts: createdAt,
        own: Boolean(author && currentUserId && author.id === currentUserId),
    };
}

function joinCurrentBoardRoom() {
    if (!socket || !socket.connected || !currentBoardId) {
        console.warn('[Realtime] Cannot join board room:', { socket: !!socket, connected: socket?.connected, boardId: currentBoardId });
        return;
    }

    const roomName = `board:${currentBoardId}`;
    console.log('[Realtime] Joining room:', roomName);
    socket.emit('board:join', currentBoardId);
}

function upsertRealtimeNote(payload) {
    if (!payload || !payload.id) {
        console.warn('[Realtime] Invalid payload for upsertRealtimeNote:', payload);
        return;
    }

    console.log('[Realtime] Received postit:created/updated:', { id: payload.id, boardId: payload.boardId });

    if (currentBoardId && payload.boardId && String(payload.boardId) !== String(currentBoardId)) {
        console.log('[Realtime] Ignoring event for different board:', { current: currentBoardId, event: payload.boardId });
        return;
    }

    const nextNote = buildNoteFromPayload(payload);
    const noteIndex = notes.findIndex((note) => String(note.id) === String(nextNote.id));

    if (noteIndex >= 0) {
        const previous = notes[noteIndex];
        nextNote.rot = previous.rot;
        nextNote.floatDelay = previous.floatDelay;
        notes[noteIndex] = nextNote;
        console.log('[Realtime] Updated existing note:', nextNote.id);
    } else {
        notes = [...notes, nextNote];
        console.log('[Realtime] Added new note:', nextNote.id);
    }

    renderNotes();
}

function removeRealtimeNote(payload) {
    if (!payload || !payload.id) {
        console.warn('[Realtime] Invalid payload for removeRealtimeNote:', payload);
        return;
    }

    console.log('[Realtime] Received postit:deleted:', { id: payload.id, boardId: payload.boardId });

    if (currentBoardId && payload.boardId && String(payload.boardId) !== String(currentBoardId)) {
        console.log('[Realtime] Ignoring deletion for different board:', { current: currentBoardId, event: payload.boardId });
        return;
    }

    notes = notes.filter((note) => String(note.id) !== String(payload.id));
    console.log('[Realtime] Deleted note:', payload.id);
    renderNotes();
}

function initRealtime() {
    return new Promise((resolve) => {
        if (typeof io === 'undefined') {
            console.error('[Realtime] Socket.io library not loaded');
            resolve();
            return;
        }

        console.log('[Realtime] Initializing Socket.io...');
        socket = io({
            transports: ['websocket', 'polling'],
            reconnection: true,
            reconnectionDelay: 1000,
            reconnectionDelayMax: 5000,
            reconnectionAttempts: 5
        });

        socket.on('connect', () => {
            console.log('[Realtime] ✓ WebSocket connected:', socket.id);
            // Try joining the current board if it's been loaded
            if (currentBoardId) {
                joinCurrentBoardRoom();
            }
            resolve();
        });

        socket.on('postit:created', upsertRealtimeNote);
        socket.on('postit:updated', upsertRealtimeNote);
        socket.on('postit:deleted', removeRealtimeNote);

        socket.on('disconnect', (reason) => {
            console.warn('[Realtime] WebSocket disconnected:', reason);
        });

        socket.on('connect_error', (error) => {
            console.error('[Realtime] Connection error:', error);
        });

        // Timeout after 5 seconds if connection doesn't establish
        setTimeout(() => {
            console.warn('[Realtime] Socket connection timeout, proceeding anyway');
            resolve();
        }, 5000);
    });
}

// --- Rendu des notes ---
// --- Rendu des notes ---
function renderNotes() {
    // On nettoie le canvas avant de redessiner
    document.querySelectorAll('.note').forEach(el => el.remove());

    notes.forEach(n => {
        // CONDITION CLÉ : Autorise l'interaction si c'est MA note OU si je suis ADMIN
        const canManage = isLoggedIn && (n.own || currentUserRole === 'ADMIN');

        const el = document.createElement('div');

        // On ajoute la classe 'owned' pour activer les styles CSS de survol et curseur
        el.className = 'note' + (canManage ? ' owned' : '');
        el.dataset.id = n.id;

        // Application des styles dynamiques
        el.style.setProperty('--base-rot', `${n.rot}deg`);
        el.style.animationDelay = n.floatDelay || '0s';
        el.style.left = n.x + 'px';
        el.style.top = n.y + 'px';
        el.style.background = COLOR_MAP[n.color] || COLOR_MAP.yellow;
        el.style.zIndex = n.zIndex || 10;

        // --- CONSTRUCTION SÉCURISÉE DES ÉLÉMENTS () ---

        // 1. Bouton de suppression
        if (canManage) {
            const delBtn = document.createElement('button');
            delBtn.className = 'note-delete';
            delBtn.dataset.id = n.id;
            delBtn.textContent = '✕';
            el.appendChild(delBtn);
        }

        // 2. Titre (si présent)
        if (n.title) {
            const titleDiv = document.createElement('div');
            titleDiv.className = 'note-title';
            Object.assign(titleDiv.style, {
                fontWeight: '700',
                marginBottom: '4px',
                fontSize: '14px',
                textTransform: 'uppercase',
                opacity: '0.7'
            });
            titleDiv.textContent = n.title; // SÉCURISÉ
            el.appendChild(titleDiv);
        }

        // 3. Corps du texte
        const textDiv = document.createElement('div');
        textDiv.className = 'note-text';
        textDiv.textContent = n.text; // SÉCURISÉ
        el.appendChild(textDiv);

        // 4. Footer (Auteur + Date)
        const footerDiv = document.createElement('div');
        footerDiv.className = 'note-footer';

        const authorSpan = document.createElement('span');
        authorSpan.textContent = n.author; // SÉCURISÉ

        const dateSpan = document.createElement('span');
        dateSpan.textContent = ` ${fmtDate(n.ts)} · ${fmtTime(n.ts)}`;

        footerDiv.append(authorSpan, dateSpan);
        el.appendChild(footerDiv);

        // --- FIN DE LA CONSTRUCTION SÉCURISÉE ---

        canvas.appendChild(el);

        // Si l'utilisateur a les droits (Propriétaire ou Admin)
        if (canManage) {
            // Édition au double-clic
            el.addEventListener('dblclick', e => {
                e.stopPropagation();
                openModal(n.x + 104, n.y + 40, n);
            });

            // Activation du Drag & Drop
            initDrag(el, n);

            // Logique du bouton de suppression
            const delBtn = el.querySelector('.note-delete');
            if (delBtn) {
                delBtn.addEventListener('click', async(e) => {
                    e.stopPropagation();

                    showDeleteConfirm(async() => {
                        try {
                            const res = await fetch(`/postits/effacer/${n.id}`, {
                                method: 'POST',
                                headers: { 'x-csrf-token': csrfToken }
                            });

                            if (res.ok) {
                                showPopup('Note supprimée avec succès', 'success', 2000);
                                await loadNotes();
                            } else {
                                const err = await res.json();
                                showPopup('Erreur : ' + err.error, 'error', 3000);
                            }
                        } catch (error) {
                            console.error("Erreur réseau suppression :", error);
                            showPopup('Erreur réseau', 'error', 3000);
                        }
                    });
                });
            }
        }
    });
}
// --- Logique de Drag & Drop ---
function initDrag(el, note) {
    let ox, oy, dragging = false;

    const stopDrag = async() => {
        if (!dragging) return;
        dragging = false;
        el.classList.remove('dragging');
        document.body.classList.remove('note-drag-active');

        // Sauvegarde de la position en BDD
        try {
            await fetch(`/postits/modifier/${note.id}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'x-csrf-token': csrfToken },
                body: JSON.stringify({
                    text: note.text,
                    title: note.title,
                    x: note.x,
                    y: note.y,
                    zIndex: note.zIndex,
                    color: note.color
                })
            });
        } catch (err) {
            console.error("Erreur sauvegarde position:", err);
        }
    };

    el.addEventListener('pointerdown', e => {
        if (e.target.classList.contains('note-delete')) return;
        highestZ++;
        note.zIndex = highestZ;
        el.style.zIndex = highestZ;
        e.preventDefault();
        el.setPointerCapture(e.pointerId);
        ox = e.clientX - note.x;
        oy = e.clientY - note.y;
        dragging = true;
        el.classList.add('dragging');
        document.body.classList.add('note-drag-active');
    });

    el.addEventListener('pointermove', e => {
        if (!dragging) return;
        note.x = e.clientX - ox;
        note.y = e.clientY - oy;
        el.style.left = note.x + 'px';
        el.style.top = note.y + 'px';
    });

    el.addEventListener('pointerup', stopDrag);
    el.addEventListener('pointercancel', stopDrag);
}

// --- Création (Double-clic sur Canvas) ---
canvas.addEventListener('dblclick', e => {
    if (!isLoggedIn || e.target.closest('.note') || e.target.closest('.menu-container')) return;
    openModal(e.clientX, e.clientY);
});

// --- Modale (Création & Édition) ---
function openModal(mx, my, existingNote = null) {
    let color = existingNote ? existingNote.color : 'yellow';
    const overlay = document.createElement('div');
    overlay.className = 'overlay';

    const modal = document.createElement('div');
    modal.className = 'modal';
    modal.style.left = Math.min(mx, innerWidth - 310) + 'px';
    modal.style.top = Math.min(my, innerHeight - 320) + 'px';

    // --- CONSTRUCTION SÉCURISÉE ---

    // 1. Titre de la modale
    const h3 = document.createElement('h3');
    h3.textContent = existingNote ? 'Modifier la note' : 'Nouvelle Note';
    modal.appendChild(h3);

    // 2. Input pour le titre
    const titleInp = document.createElement('input');
    titleInp.type = 'text';
    titleInp.id = 'modalTitle';
    titleInp.placeholder = 'Titre (optionnel)';
    titleInp.value = existingNote ? (existingNote.title || '') : '';
    Object.assign(titleInp.style, {
        width: '100%',
        marginBottom: '10px',
        padding: '8px',
        borderRadius: '6px',
        border: '1px solid var(--dot)',
        fontFamily: "'Inter', sans-serif",
        fontSize: '13px'
    });
    modal.appendChild(titleInp);

    // 3. Textarea pour le message
    const textTa = document.createElement('textarea');
    textTa.id = 'modalText';
    textTa.placeholder = 'Votre message...';
    textTa.autofocus = true;
    textTa.value = existingNote ? existingNote.text : '';
    modal.appendChild(textTa);

    // 4. Color Picker
    const colorPicker = document.createElement('div');
    colorPicker.className = 'color-picker';
    COLORS.forEach(c => {
        const btn = document.createElement('button');
        btn.className = 'color-dot' + (c === color ? ' selected' : '');
        btn.dataset.color = c;
        btn.style.background = COLOR_MAP[c];
        colorPicker.appendChild(btn);
    });
    modal.appendChild(colorPicker);

    // 5. Actions (Boutons)
    const actionsDiv = document.createElement('div');
    actionsDiv.className = 'modal-actions';

    const cancelBtn = document.createElement('button');
    cancelBtn.className = 'btn-cancel';
    cancelBtn.textContent = 'Annuler';

    const pinBtn = document.createElement('button');
    pinBtn.className = 'btn-pin';
    pinBtn.textContent = existingNote ? 'Enregistrer' : 'Épingler';

    actionsDiv.append(cancelBtn, pinBtn);
    modal.appendChild(actionsDiv);

    // --- FIN DE LA CONSTRUCTION ---

    overlay.appendChild(modal);
    document.body.appendChild(overlay);

    // Focus et curseur à la fin
    textTa.focus();
    if (existingNote) textTa.setSelectionRange(textTa.value.length, textTa.value.length);

    // Validation
    const validate = () => { pinBtn.disabled = !textTa.value.trim(); };
    textTa.addEventListener('input', validate);
    validate();

    // Logique du Color Picker
    colorPicker.querySelectorAll('.color-dot').forEach(dot => {
        dot.addEventListener('click', () => {
            colorPicker.querySelectorAll('.color-dot').forEach(d => d.classList.remove('selected'));
            dot.classList.add('selected');
            color = dot.dataset.color;
        });
    });

    const close = () => overlay.remove();
    overlay.addEventListener('click', e => { if (e.target === overlay) close(); });
    cancelBtn.addEventListener('click', close);
    modal.addEventListener('click', e => e.stopPropagation());

    pinBtn.addEventListener('click', async() => {
        const textValue = textTa.value.trim();
        const titleValue = titleInp.value.trim();
        if (!textValue) return;

        const url = existingNote ? `/postits/modifier/${existingNote.id}` : '/postits/ajouter';

        try {
            const res = await fetch(url, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'x-csrf-token': csrfToken
                },
                body: JSON.stringify({
                    title: titleValue,
                    text: textValue,
                    x: existingNote ? existingNote.x : mx - 104,
                    y: existingNote ? existingNote.y : my - 40,
                    zIndex: existingNote ? existingNote.zIndex : highestZ,
                    color: color
                })
            });

            if (res.ok) {
                close();
                const successMessage = existingNote ? 'Note mise à jour avec succès' : 'Note ajoutée avec succès';
                showPopup(successMessage, 'success', 2000);
                await loadNotes();
            } else {
                const err = await res.json();
                showPopup('Erreur : ' + err.error, 'error', 3000);
            }
        } catch (err) {
            console.error("Erreur fetch:", err);
            showPopup('Erreur réseau', 'error', 3000);
        }
    });
}

// --- Gestion du Menu ---
const menuTrigger = document.getElementById('menuTrigger');
const menuDropdown = document.getElementById('menuDropdown');
const authBtn = document.getElementById('authBtn');
const menuUserInfo = document.getElementById('menuUserInfo');
const userNameDisplay = document.getElementById('userNameDisplay');

function updateMenuUI() {
    if (isLoggedIn) {
        if (menuUserInfo) menuUserInfo.style.display = 'block';
        if (userNameDisplay) userNameDisplay.textContent = currentUser;

        authBtn.className = 'menu-item logout';
        authBtn.style.color = '#ff4d4d'; // Petite touche rouge pour logout


        authBtn.textContent = 'Déconnexion';
    } else {
        if (menuUserInfo) menuUserInfo.style.display = 'none';

        authBtn.className = 'menu-item';
        authBtn.style.color = '';


        authBtn.textContent = 'Se connecter';
    }
}
// --- Logique de Connexion / Déconnexion ---
if (authBtn) {
    authBtn.addEventListener('click', async(e) => {
        if (isLoggedIn) {
            e.preventDefault();
            // Au lieu du confirm(), on affiche le modal Post-it
            logoutModal.style.display = 'flex';
        } else {
            window.location.href = '/login';
        }
    });
}

// Gestion des clics à l'intérieur du popup Post-it
if (cancelLogoutBtn) {
    cancelLogoutBtn.addEventListener('click', () => {
        logoutModal.style.display = 'none'; // On ferme simplement
    });
}

if (confirmLogoutBtn) {
    confirmLogoutBtn.addEventListener('click', async() => {
        try {
            const res = await fetch('/auth/logout', {
                method: 'POST',
                headers: { 'x-csrf-token': csrfToken }
            });

            if (res.ok) {
                window.location.reload();
            }
        } catch (err) {
            console.error("Erreur lors de la déconnexion:", err);
            logoutModal.style.display = 'none';
        }
    });
}

// Optionnel : fermer le modal si on clique sur le fond sombre
if (logoutModal) {
    logoutModal.addEventListener('click', (e) => {
        if (e.target === logoutModal) {
            logoutModal.style.display = 'none';
        }
    });
}

if (menuTrigger) {
    menuTrigger.addEventListener('click', (e) => {
        e.stopPropagation();
        menuDropdown.classList.toggle('active');
    });
    document.addEventListener('click', () => menuDropdown.classList.remove('active'));
}

// --- Initialisation au chargement ---
async function initApp() {
    try {
        // 1. Récupérer l'identité de l'utilisateur
        const authRes = await fetch('/auth/me');
        const authData = await authRes.json();

        if (authData.authenticated) {
            isLoggedIn = true;
            currentUserId = authData.user.id;
            currentUser = authData.user.username;
            currentUserRole = authData.user.role;
            if (userNameDisplay) userNameDisplay.textContent = currentUser;
        } else {
            isLoggedIn = false;
            currentUserId = null;
            currentUser = 'Invité';
        }

        // 2. Récupérer le Token CSRF
        const csrfRes = await fetch('/auth/csrf-token');
        const csrfData = await csrfRes.json();
        csrfToken = csrfData.csrfToken;

        // Dans updateMenuUI ou initApp après avoir reçu les données de /auth/me
        const adminLink = document.getElementById('adminLink');

        if (isLoggedIn && currentUserRole === 'ADMIN') {
            adminLink.style.display = 'flex';
        } else {
            adminLink.style.display = 'none';
        }

        // 3. Charger les notes et l'UI
        await loadNotes();
        updateMenuUI();

    } catch (err) {
        console.error("Erreur d'initialisation :", err);
    }
}

async function loadNotes() {
    try {
        console.log('[App] Loading notes...');
        const response = await fetch('/postits/liste');
        const data = await response.json();
        const postits = Array.isArray(data) ? data : (Array.isArray(data.postits) ? data.postits : []);
        const boardId = Array.isArray(data) ?
            (postits[0] && postits[0].boardId ? String(postits[0].boardId) : null) :
            (data.boardId ? String(data.boardId) : null);

        console.log('[App] Notes loaded, boardId:', boardId);
        currentBoardId = boardId;

        // Try to join the board room if socket is ready
        joinCurrentBoardRoom();

        const previousVisualById = new Map(
            notes.map((note) => [String(note.id), { rot: note.rot, floatDelay: note.floatDelay }])
        );

        notes = postits.map((n) => {
            const previousVisual = previousVisualById.get(String(n.id));
            return {
                id: n.id,
                title: n.title || '',
                text: n.text,
                author: n.author ? n.author.username : 'Inconnu',
                rot: previousVisual ? previousVisual.rot : (Math.random() - 0.5) * 6,
                floatDelay: previousVisual ? previousVisual.floatDelay : `${Math.random() * -4}s`,
                color: n.color || 'yellow',
                x: n.x,
                y: n.y,
                zIndex: n.zIndex,
                ts: new Date(n.createdAt),
                own: n.author && n.author.id === currentUserId
            };
        });

        renderNotes();
    } catch (err) {
        console.error("Erreur chargement notes :", err);
    }
}

// --- Initialisation au chargement de la page ---
(async() => {
    try {
        console.log('[App] Initializing...');

        // 1. Initialize Socket.io first and wait for connection
        console.log('[App] Setting up real-time connection...');
        await initRealtime();

        // 2. Initialize app (load auth, csrf token, notes)
        console.log('[App] Loading app data...');
        await initApp();

        console.log('[App] ✓ Initialization complete');
    } catch (err) {
        console.error('[App] Initialization error:', err);
    }
})();