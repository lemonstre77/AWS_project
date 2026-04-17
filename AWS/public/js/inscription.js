(function() {
    // 1. Récupération des éléments du DOM
    const form = document.getElementById('insForm');
    const popup = document.getElementById('customPopup');
    const closeBtn = document.getElementById('closePopup');
    const popupTitle = document.getElementById('popupTitle');
    const popupMessage = document.getElementById('popupMessage');
    const togglePasswordButton = document.getElementById('togglePassword');
    const passwordInput = document.getElementById('mdp');
    const confirmInput = document.getElementById('confirm');
    // Note : on n'utilise plus popupIcon car on est sur le style Post-it pur

    /**
     * Affiche le popup personnalisé style Post-it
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
                window.location.href = '/login';
            }
        };
    }

    /**
     * Affiche un message d'erreur sous un champ spécifique
     */
    function showErr(id) {
        const el = document.getElementById(id);
        if (el) el.style.display = "block";
    }

    /**
     * Cache tous les messages d'erreur
     */
    function clearErrs() {
        document.querySelectorAll(".msg-err").forEach(e => e.style.display = "none");
    }

    if (togglePasswordButton && passwordInput && confirmInput) {
        togglePasswordButton.addEventListener('click', function() {
            const isHidden = passwordInput.type === 'password';
            const inputType = isHidden ? 'text' : 'password';
            passwordInput.type = inputType;
            confirmInput.type = inputType;
            togglePasswordButton.textContent = isHidden ? '🙈' : '👁️';
            togglePasswordButton.setAttribute('aria-label', isHidden ? 'Masquer le mot de passe' : 'Afficher le mot de passe');
        });
    }

    // 2. Gestion de la soumission du formulaire
    form.addEventListener("submit", async function(e) {
        e.preventDefault();
        clearErrs();

        // Récupération des valeurs
        const nom = document.getElementById("nom").value.trim();
        const email = document.getElementById("email").value.trim();
        const mdp = document.getElementById("mdp").value;
        const conf = document.getElementById("confirm").value;
        const accepte = document.getElementById("accepte").checked;

        let valid = true;

        // --- VALIDATIONS FRONT-END ---
        if (!nom) {
            showErr("errNom");
            valid = false;
        }

        if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
            showErr("emailErr");
            valid = false;
        }

        if (!/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z\d]).{12,}$/.test(mdp)) {
            showErr("mdpErr");
            valid = false;
        }

        if (mdp !== conf) {
            showErr("confErr");
            valid = false;
        }

        if (!accepte) {
            showErr("accepteErr");
            valid = false;
        }

        if (!valid) return;

        try {
            // A. Récupération du Token CSRF
            const csrfRes = await fetch('/auth/csrf-token');
            if (!csrfRes.ok) throw new Error("Erreur CSRF");
            const { csrfToken } = await csrfRes.json();

            // B. Envoi des données
            const response = await fetch('/auth/signup', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'x-csrf-token': csrfToken
                },
                body: JSON.stringify({
                    nom: nom,
                    email: email,
                    mdp: mdp
                })
            });

            const resultat = await response.json();

            if (response.ok) {
                showPopup("Libération réussie !", "Ton compte a été créé. Véerifie ton mail et prépare tes post-its !", true);
            } else {
                const details = Array.isArray(resultat.details) ?
                    resultat.details.map((d) => d && d.message).filter(Boolean).join(' | ') :
                    '';
                const serverMessage = details || resultat.error || "Une erreur est survenue.";
                showPopup("Oups...", serverMessage, false);
            }
        } catch (error) {
            showPopup("Erreur réseau", "Impossible de joindre le serveur. Vérifie ta connexion.", false);
        }
    });
})();