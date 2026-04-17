(async function() {
    const form = document.getElementById('resetPasswordForm');
    const submitBtn = document.getElementById('submitResetBtn');
    const submitText = document.getElementById('submitResetText');
    const spinner = document.getElementById('submitResetSpinner');
    const newPasswordInput = document.getElementById('newPassword');

    const popup = document.getElementById('customPopup');
    const closeBtn = document.getElementById('closePopup');
    const popupTitle = document.getElementById('popupTitle');
    const popupMessage = document.getElementById('popupMessage');

    function showPopup(title, message, isSuccess) {
        popupTitle.innerText = title;
        popupMessage.innerText = message;
        popupTitle.style.color = isSuccess ? '#333' : '#e74c3c';
        popup.classList.add('active');
        closeBtn.onclick = function() {
            popup.classList.remove('active');
            if (isSuccess) {
                window.location.href = '/login';
            }
        };
    }

    function resetButton() {
        submitBtn.disabled = false;
        if (submitText) submitText.textContent = 'Réinitialiser';
        if (spinner) spinner.style.display = 'none';
    }

    const params = new URLSearchParams(window.location.search);
    const token = params.get('token') || '';

    if (!token) {
        showPopup('Lien invalide', 'Le lien de réinitialisation est invalide.', false);
    }

    form.addEventListener('submit', async function(e) {
        e.preventDefault();

        const newPassword = newPasswordInput ? newPasswordInput.value : '';
        if (!newPassword) {
            showPopup('Champ requis', 'Veuillez saisir un nouveau mot de passe.', false);
            return;
        }

        submitBtn.disabled = true;
        if (submitText) submitText.textContent = 'Validation...';
        if (spinner) spinner.style.display = 'inline-block';

        try {
            const csrfRes = await fetch('/auth/csrf-token');
            if (!csrfRes.ok) throw new Error('Erreur de jeton CSRF');
            const { csrfToken } = await csrfRes.json();

            const res = await fetch('/auth/reset-password', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'x-csrf-token': csrfToken,
                },
                body: JSON.stringify({ token, newPassword }),
            });

            const payload = await res.json();
            if (!res.ok) {
                showPopup('Erreur', payload.error || 'Impossible de réinitialiser.', false);
                resetButton();
                return;
            }

            showPopup('Mot de passe changé', payload.message || 'Votre mot de passe est mis à jour.', true);
        } catch (error) {
            showPopup('Erreur réseau', 'Serveur injoignable.', false);
            resetButton();
        }
    });
})();