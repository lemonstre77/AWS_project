/**
 * SETTINGS.JS - Gestion dynamique du profil utilisateur
 * Compatible CSP (pas d'inline JS)
 */

let mode = '';
let csrfToken = '';

// --- INITIALISATION ---
async function initSettings() {
    try {
        // 1. Récupération du Token CSRF pour sécuriser les formulaires
        const csrfRes = await fetch('/auth/csrf-token');
        const csrfData = await csrfRes.json();
        csrfToken = csrfData.csrfToken;

        // 2. Récupération des données de l'utilisateur connecté
        const res = await fetch('/auth/me');
        const data = await res.json();

        if (data.authenticated) {
            const user = data.user;

            // Remplissage des champs d'information
            document.getElementById('uname').textContent = `${user.username}`;
            document.getElementById('email').textContent = user.email || 'Non renseigné';
            
            // Affichage du compte de Post-its (récupéré via _count dans Prisma)
            const count = user._count?.postIts || 0;
            document.getElementById('postit-count').textContent = `• ${count} Post-it${count > 1 ? 's' : ''} créé${count > 1 ? 's' : ''}`;
            
            // Affichage du rôle et personnalisation des permissions
            document.getElementById('role-title').textContent = `🔑 Rôle : ${user.role}`;
            updatePermissionsUI(user.role);

            // Gestion du statut de l'email
            const estat = document.getElementById('estat');
            const vbtn = document.getElementById('vbtn');
            if (user.isEmailVerified) {
                estat.textContent = '✓ (Vérifié)';
                estat.className = 'status ok';
                vbtn.style.display = 'none';
            } else {
                estat.textContent = '(Non vérifié)';
                vbtn.style.display = 'inline-block';
            }
        } else {
            // Redirection si la session a expiré
            window.location.href = '/login';
        }
    } catch (err) {
        console.error("Erreur d'initialisation :", err);
    }
}

// --- INTERFACE DES PERMISSIONS ---
function updatePermissionsUI(role) {
    const details = document.getElementById('role-details');
    
    details.textContent = ''; 

    let permissions = [];

    if (role === 'ADMIN') {
        permissions = [
            "Accès total au panneau d'administration",
            "Modération de tous les Post-its du tableau",
            "Gestion complète des utilisateurs"
        ];
    } else if (role === 'MODERATOR') {
        permissions = [
            "Créer et modifier ses propres Post-its",
            "Supprimer les messages inappropriés d'autrui",
            "Accès aux outils de modération"
        ];
    } else {
        permissions = [
            "Créer et modifier ses propres Post-its",
            "Personnaliser les couleurs de vos notes",
            "Accès en lecture/écriture au tableau partagé"
        ];
    }

    permissions.forEach(text => {
        const p = document.createElement('p');
        p.textContent = `• ${text}`;
        details.appendChild(p);
    });
}

// --- GESTION DE LA MODALE (POPUP) ---
function pop(t) {
    mode = t;
    const i = document.getElementById('mi'); // Premier input
    const b = document.getElementById('mb'); // Bouton valider
    const mt = document.getElementById('mt'); // Titre modale
    const md = document.getElementById('md'); // Description modale
    const fieldsContainer = document.getElementById('modal-fields');
    
    // Nettoyage d'un éventuel second champ (pour le mot de passe)
    const extraInput = document.getElementById('mi-extra');
    if (extraInput) extraInput.remove();

    b.className = 'ms';
    i.style.display = 'block';
    i.type = 'text';
    i.value = '';

    if (t === 'username') {
        mt.textContent = 'Modifier le nom';
        md.textContent = "Entrez votre nouveau nom d'utilisateur.";
        i.placeholder = 'Nouveau nom';
        b.textContent = 'Enregistrer';
    } 
    else if (t === 'password') {
        mt.textContent = 'Modifier le mot de passe';
        md.textContent = 'Saisissez votre mot de passe actuel ET le nouveau.';
        i.type = 'password';
        i.placeholder = 'Mot de passe actuel';
        
        // Création dynamique du champ pour le nouveau MDP
        const newPass = document.createElement('input');
        newPass.id = 'mi-extra';
        newPass.type = 'password';
        newPass.placeholder = 'Nouveau mot de passe';
        newPass.style.marginTop = '10px';
        fieldsContainer.appendChild(newPass);
        
        b.textContent = 'Enregistrer';
    } 
    else if (t === 'email') {
        mt.textContent = "Modifier l'email";
        md.textContent = 'Entrez votre nouvelle adresse email.';
        i.placeholder = 'Nouvel email';
        b.textContent = 'Enregistrer';
    } 
    else if (t === 'delete') {
        mt.textContent = 'Supprimer le compte';
        md.textContent = 'Veuillez saisir votre mot de passe actuel pour confirmer la suppression définitive.';
        i.placeholder = 'Votre mot de passe';
        i.type = 'password'; // On change le type ici
        b.textContent = 'Supprimer';
        b.classList.add('red');
    }
    
    document.getElementById('ov').classList.add('open');
    i.focus();
}

function hide() {
    document.getElementById('ov').classList.remove('open');
}

// --- SAUVEGARDE DES DONNÉES ---
async function save() {
    const v = document.getElementById('mi').value.trim();
    if (!v) return;

    // Pour la suppression, on envoie la valeur (le mot de passe) dans le payload
    let payload = { type: mode, value: v };

    // Si on est en mode password (changement de MDP), on garde ta logique précédente
    if (mode === 'password') {
        const extraV = document.getElementById('mi-extra')?.value.trim();
        if (!extraV) { alert('Saisissez le nouveau mot de passe'); return; }
        payload.oldPassword = v;
        payload.value = extraV;
    }

    try {
        const url = mode === 'delete' ? '/auth/delete-account' : '/auth/update-profile';
        const res = await fetch(url, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'x-csrf-token': csrfToken
            },
            body: JSON.stringify(payload)
        });

        const data = await res.json();

        if (res.ok) {
            if (mode === 'delete') {
                alert('Compte supprimé avec succès.');
                window.location.href = '/';
            } else {
                alert('Mise à jour réussie !');
                window.location.reload();
            }
        } else {
            // Ici, si le mot de passe est faux, le serveur renverra l'erreur
            alert('Erreur : ' + (data.error || 'Une erreur est survenue'));
        }
    } catch (err) {
        console.error("Erreur :", err);
    }
    hide();
}

// --- ÉCOUTEURS D'ÉVÉNEMENTS (Respect CSP) ---
document.addEventListener('DOMContentLoaded', () => {
    // Initialisation globale
    initSettings();

    // Gestion des boutons avec attribut data-action
    document.querySelectorAll('[data-action]').forEach(btn => {
        btn.addEventListener('click', () => pop(btn.dataset.action));
    });

    // Bouton de vérification
    const vbtn = document.getElementById('vbtn');
    if (vbtn) {
        vbtn.addEventListener('click', () => alert("Lien envoyé par email !"));
    }

    // Contrôles de la modale
    document.getElementById('cancelModal').addEventListener('click', hide);
    document.getElementById('mb').addEventListener('click', save);

    // Fermeture si clic à l'extérieur de la boîte blanche
    document.getElementById('ov').addEventListener('click', (e) => {
        if (e.target.id === 'ov') hide();
    });
});