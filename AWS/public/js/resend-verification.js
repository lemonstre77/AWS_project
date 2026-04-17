(async function() {
    const form = document.getElementById('resendVerificationForm');
    const submitBtn = document.getElementById('submitResendBtn');
    const submitText = document.getElementById('submitResendText');
    const spinner = document.getElementById('submitResendSpinner');
    const identifierInput = document.getElementById('identifier');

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
        if (submitText) submitText.textContent = 'Renvoyer';
        if (spinner) spinner.style.display = 'none';
    }

    form.addEventListener('submit', async function(e) {
        e.preventDefault();
        const identifier = identifierInput ? identifierInput.value.trim() : '';
        if (!identifier) {
            showPopup('Champ requis', 'Veuillez saisir votre email ou nom utilisateur.', false);
            return;
        }

        submitBtn.disabled = true;
        if (submitText) submitText.textContent = 'Envoi...';
        if (spinner) spinner.style.display = 'inline-block';

        try {
            const csrfRes = await fetch('/auth/csrf-token');
            if (!csrfRes.ok) throw new Error('Erreur de jeton CSRF');
            const { csrfToken } = await csrfRes.json();

            const res = await fetch('/auth/resend-verification', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'x-csrf-token': csrfToken,
                },
                body: JSON.stringify({ identifier }),
            });

            const payload = await res.json();
            if (!res.ok) {
                showPopup('Erreur', payload.error || 'Impossible de renvoyer l\'email.', false);
                resetButton();
                return;
            }

            showPopup('Email envoyé', payload.message || 'Vérifiez votre boite mail.', true);
        } catch (error) {
            showPopup('Erreur réseau', 'Serveur injoignable.', false);
            resetButton();
        }
    });
})();