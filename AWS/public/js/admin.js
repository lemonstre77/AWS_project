/**
 * ADMIN.JS - Gestion dynamique des utilisateurs
 * Gère l'affichage, le filtrage et la modification des rôles
 */

let users = [];
let activeFilter = null;
let selectedUserId = null;

// --- INITIALISATION ---

async function initAdmin() {
    await fetchUsers();
    setupEventListeners();
}

async function fetchUsers() {
    try {
        const res = await fetch('/auth/admin/users');
        if (!res.ok) throw new Error("Erreur lors de la récupération");

        users = await res.json();

        // Mise à jour du compteur dans le HTML
        const countEl = document.getElementById('user-count');
        if (countEl) countEl.textContent = `${users.length} utilisateur${users.length > 1 ? 's' : ''} inscrit${users.length > 1 ? 's' : ''}`;

        renderTable();
    } catch (err) {
        console.error("Erreur chargement utilisateurs:", err);
        document.getElementById("user-table").innerHTML = `<tr><td colspan="4" style="text-align:center; padding:20px; color:#ef4444;">Erreur de chargement des données.</td></tr>`;
    }
}

function renderTable() {
    const tbody = document.getElementById("user-table");
    const filtered = activeFilter ? users.filter(u => u.role === activeFilter) : users;

    if (filtered.length === 0) {
        tbody.innerHTML = `<tr><td colspan="4" style="text-align:center; padding:20px; color:#94a3b8;">Aucun utilisateur trouvé.</td></tr>`;
        return;
    }

    tbody.innerHTML = filtered.map(u => {
        const firstLetter = u.username ? u.username[0].toUpperCase() : '?';
        return `
        <tr>
          <td>
            <div class="user-cell">
              <div class="avatar">${firstLetter}</div>
              <span class="user-name">${u.username}</span>
            </div>
          </td>
          <td class="email">${u.email}</td>
          <td class="date">${new Date(u.createdAt).toLocaleDateString('fr-FR')}</td>
          <td>
            <span class="role-badge md ${u.role} clickable" data-id="${u.id}">
              ${u.role}
              <svg class="arrow" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                <path d="m6 9 6 6 6-6"/>
              </svg>
            </span>
          </td>
          <td>
            <button class="delete-btn" data-id="${u.id}" title="Supprimer l'utilisateur">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M3 6h18"/><path d="M8 6v12a2 2 0 0 0 2 2h4a2 2 0 0 0 2-2V6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M5 6l1-1h12l1 1"/>
              </svg>
            </button>
          </td>
        </tr>
      `
    }).join("");
}

async function updateRole(userId, newRole) {
    try {
        const csrfRes = await fetch('/auth/csrf-token');
        const { csrfToken } = await csrfRes.json();
        const res = await fetch('/auth/admin/update-role', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'x-csrf-token': csrfToken,
            },
            body: JSON.stringify({ userId, newRole })
        });

        if (res.ok) {
            const userIndex = users.findIndex((u) => u.id === userId);
            if (userIndex !== -1) users[userIndex].role = newRole;
            renderTable();
        } else {
            const err = await res.json();
            alert(`Erreur : ${err.error || 'Impossible de modifier le rôle'}`);
        }
    } catch (err) {
        console.error('Erreur update role:', err);
    }
}

async function deleteUser(userId) {
    const user = users.find(u => u.id === userId);
    if (!user) return;

    showDeleteUserConfirm(user.username, async() => {
        try {
            const csrfRes = await fetch('/auth/csrf-token');
            const { csrfToken } = await csrfRes.json();
            const res = await fetch('/auth/admin/delete-user', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'x-csrf-token': csrfToken,
                },
                body: JSON.stringify({ userId })
            });

            if (res.ok) {
                users = users.filter(u => u.id !== userId);
                renderTable();
                showDeleteSuccessPopup();
            } else {
                const err = await res.json();
                alert(`Erreur : ${err.error || 'Impossible de supprimer l\'utilisateur'}`);
            }
        } catch (err) {
            console.error('Erreur delete user:', err);
            alert('Erreur lors de la suppression');
        }
    });
}

function showDeleteUserConfirm(username, onConfirm) {
    const overlay = document.createElement('div');
    overlay.style.cssText = `
        position: fixed;
        top: 0;
        left: 0;
        width: 100%;
        height: 100%;
        background: rgba(0, 0, 0, 0.7);
        display: flex;
        align-items: center;
        justify-content: center;
        z-index: 9999;
        backdrop-filter: blur(2px);
    `;

    const modal = document.createElement('div');
    modal.style.cssText = `
        background: linear-gradient(135deg, rgba(13, 18, 34, 0.95), rgba(14, 18, 34, 0.95));
        padding: 32px;
        border-radius: 14px;
        box-shadow: 0 8px 32px rgba(0, 0, 0, 0.4);
        border: 1px solid rgba(194, 212, 255, 0.2);
        text-align: center;
        min-width: 340px;
        color: #f4f8ff;
    `;

    modal.innerHTML = `
        <h3 style="margin: 0 0 12px 0; font-size: 18px; color: #f4f8ff;">Supprimer l'utilisateur ?</h3>
        <p style="margin: 0 0 24px 0; font-size: 14px; color: #a9b6d3; line-height: 1.5;">Êtes-vous sûr de vouloir supprimer <strong>${username}</strong> ? Cette action est irréversible et supprimera aussi ses notes.</p>
        <div style="display: flex; gap: 12px; justify-content: center;">
            <button id="confirmDeleteUserBtn" style="padding: 10px 24px; background-color: #ff4f74; color: white; border: none; border-radius: 8px; cursor: pointer; font-size: 14px; font-weight: 600; transition: all 0.2s ease;">Oui, supprimer</button>
            <button id="cancelDeleteUserBtn" style="padding: 10px 24px; background-color: rgba(194, 212, 255, 0.15); color: #a9b6d3; border: 1px solid rgba(194, 212, 255, 0.3); border-radius: 8px; cursor: pointer; font-size: 14px; font-weight: 600; transition: all 0.2s ease;">Annuler</button>
        </div>
    `;

    overlay.appendChild(modal);
    document.body.appendChild(overlay);

    const confirmBtn = document.getElementById('confirmDeleteUserBtn');
    const cancelBtn = document.getElementById('cancelDeleteUserBtn');

    confirmBtn.addEventListener('mouseover', () => {
        confirmBtn.style.background = '#ff3860';
    });
    confirmBtn.addEventListener('mouseout', () => {
        confirmBtn.style.background = '#ff4f74';
    });

    cancelBtn.addEventListener('mouseover', () => {
        cancelBtn.style.background = 'rgba(194, 212, 255, 0.25)';
    });
    cancelBtn.addEventListener('mouseout', () => {
        cancelBtn.style.background = 'rgba(194, 212, 255, 0.15)';
    });

    confirmBtn.addEventListener('click', () => {
        overlay.remove();
        onConfirm();
    });

    cancelBtn.addEventListener('click', () => {
        overlay.remove();
    });

    overlay.addEventListener('click', (e) => {
        if (e.target === overlay) overlay.remove();
    });
}

function showDeleteSuccessPopup() {
    const popup = document.createElement('div');
    popup.style.cssText = `
        position: fixed;
        top: 20px;
        right: 20px;
        padding: 14px 20px;
        background-color: #4caf50;
        color: white;
        border-radius: 8px;
        box-shadow: 0 4px 12px rgba(0, 0, 0, 0.3);
        z-index: 10000;
        font-size: 14px;
        font-weight: 500;
        animation: slideIn 0.3s ease-out;
    `;
    popup.textContent = '✅ Utilisateur supprimé avec succès';
    document.body.appendChild(popup);
    setTimeout(() => popup.remove(), 3000);
}

// --- GESTION DES ÉVÉNEMENTS (Respect CSP) ---

function setupEventListeners() {
    const dropdown = document.getElementById('role-dropdown');

    // Clic sur le tableau (Délégation d'événement pour les badges et boutons)
    document.getElementById('user-table').addEventListener('click', (e) => {
        const badge = e.target.closest('.role-badge.clickable');
        if (badge) {
            selectedUserId = badge.dataset.id;
            const rect = badge.getBoundingClientRect();

            // Positionnement du dropdown
            dropdown.style.top = `${rect.bottom + window.scrollY + 5}px`;
            dropdown.style.left = `${rect.left}px`;
            dropdown.style.display = 'block';
            e.stopPropagation();
        }

        // Bouton delete
        const deleteBtn = e.target.closest('.delete-btn');
        if (deleteBtn) {
            const userId = deleteBtn.dataset.id;
            deleteUser(userId);
        }
    });

    // Clic sur une option du dropdown
    dropdown.addEventListener('click', (e) => {
        const option = e.target.closest('.role-option');
        if (option && selectedUserId) {
            const newRole = option.dataset.role;
            updateRole(selectedUserId, newRole);
            dropdown.style.display = 'none';
        }
    });

    // Fermer le dropdown si on clique ailleurs
    document.addEventListener('click', () => {
        dropdown.style.display = 'none';
    });

    // Filtres par rôle
    document.getElementById("filters").addEventListener("click", e => {
        const pill = e.target.closest(".filter-pill");
        if (!pill) return;

        const role = pill.dataset.role;
        activeFilter = activeFilter === role ? null : role;

        document.querySelectorAll(".filter-pill").forEach(p => {
            p.classList.toggle("dimmed", activeFilter && p.dataset.role !== activeFilter);
        });

        renderTable();
    });

    // Bouton actualiser
    const refreshBtn = document.getElementById('refreshBtn');
    if (refreshBtn) {
        refreshBtn.addEventListener('click', fetchUsers);
    }
}

// Lancement
document.addEventListener('DOMContentLoaded', initAdmin);