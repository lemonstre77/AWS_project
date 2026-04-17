(async function() {
    // 1. Récupération des éléments du formulaire
    const form = document.getElementById('formConn');
    const btnConn = document.getElementById('btnConn');
    const btnText = document.getElementById('btnText');
    const spinner = document.getElementById('spinner');
    const usernameInput = document.getElementById('nom');
    const passwordInput = document.getElementById('mdp');
    const togglePasswordButton = document.getElementById('togglePasswordLogin');

    // 2. Récupération des éléments du Popup Post-it
    const popup = document.getElementById('customPopup');
    const closeBtn = document.getElementById('closePopup');
    const popupTitle = document.getElementById('popupTitle');
    const popupMessage = document.getElementById('popupMessage');

    /**
     * Affiche le popup style Post-it (identique à l'inscription)
     */
    function showPopup(title, message, isSuccess) {
        popupTitle.innerText = title;
        popupMessage.innerText = message;

        // Couleur du titre : noir pour succès, rouge pour erreur
        popupTitle.style.color = isSuccess ? '#333' : '#e74c3c';

        // Affiche l'overlay
        popup.classList.add('active');

        // Action du bouton de fermeture
        closeBtn.onclick = function() {
            popup.classList.remove('active');
            if (isSuccess) {
                // Redirection vers l'accueil si la connexion est réussie
                window.location.href = '/';
            }
        };
    }

    /**
     * Réinitialise l'état du bouton après une erreur
     */
    function resetButton() {
        btnConn.disabled = false;
        if (btnText) btnText.textContent = 'Login';
        if (spinner) spinner.style.display = 'none';
    }

    if (togglePasswordButton && passwordInput) {
        togglePasswordButton.addEventListener('click', function() {
            const isHidden = passwordInput.type === 'password';
            passwordInput.type = isHidden ? 'text' : 'password';
            togglePasswordButton.textContent = isHidden ? '🙈' : '👁️';
            togglePasswordButton.setAttribute('aria-label', isHidden ? 'Masquer le mot de passe' : 'Afficher le mot de passe');
            passwordInput.focus();
        });
    }

    if (usernameInput && passwordInput) {
        usernameInput.addEventListener('keydown', function(e) {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            passwordInput.focus();
        });
    }

    // 3. Gestion de la soumission
    form.addEventListener('submit', async function(e) {
        e.preventDefault();

        // Récupération des valeurs des inputs
        // Note : j'utilise 'nom' car c'est l'ID que tu avais mis, vérifie dans ton HTML
        const username = usernameInput ? usernameInput.value.trim() : '';
        const mdp = passwordInput ? passwordInput.value : '';

        // État de chargement visuel
        btnConn.disabled = true;
        if (btnText) btnText.textContent = 'Vérification...';
        if (spinner) spinner.style.display = 'inline-block';

        try {
            // A. Récupérer le token CSRF (Indispensable avec csurf)
            const csrfRes = await fetch('/auth/csrf-token');
            if (!csrfRes.ok) throw new Error("Erreur de jeton CSRF");
            const { csrfToken } = await csrfRes.json();

            // B. Tentative de connexion vers le backend
            const response = await fetch('/auth/login', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'x-csrf-token': csrfToken
                },
                body: JSON.stringify({
                    username: username, // le backend attend 'username'
                    password: mdp // le backend attend 'password'
                })
            });

            const result = await response.json();

            if (response.ok) {
                // Succès ! On affiche le Post-it de bienvenue
                showPopup("Bon retour !", "Heureux de vous revoir ! Vos notes vous attendent.", true);
            } else {
                // Erreur (Mauvais mdp, utilisateur inconnu, ou trop de tentatives)
                showPopup("Accès refusé", result.error || "Identifiants incorrects.", false);
                resetButton();
            }

        } catch (err) {
            console.error("Erreur technique :", err);
            showPopup("Erreur réseau", "Le serveur est injoignable pour le moment.", false);
            resetButton();
        }
    });
})();