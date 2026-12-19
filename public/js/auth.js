// Client-side behaviour for forms and buttons.
// Our Content-Security-Policy blocks inline scripts, so this lives in its own file.
//
// Any <form data-auth-form> is handled here. Optional attributes:
//   data-method="PATCH"            HTTP method (default POST)
//   data-redirect="/somewhere"     where to go after success (default "/")
//   data-success-message="..."     stay on the page and show this message instead
//   data-reset-on-success          clear the form after success

(function () {
  'use strict';

  const apiFetch = window.CineReserve.apiFetch; // renews an expired access token automatically

  async function readJson(response) {
    try {
      return await response.json();
    } catch (err) {
      return {}; // response was not JSON
    }
  }

  // Show text in a message box, or hide the box when text is empty.
  function setBox(box, text) {
    if (!box) return;
    box.textContent = text || '';
    box.hidden = !text;
  }

  function clearMessages(form) {
    setBox(form.querySelector('.form-error'), '');
    setBox(form.querySelector('.form-success'), '');
    form.querySelectorAll('[data-error-for]').forEach((el) => {
      el.textContent = '';
    });
  }

  function showErrors(form, body) {
    // Field-level errors (validation) go under each input.
    let shownInline = false;
    if (Array.isArray(body.errors)) {
      body.errors.forEach((error) => {
        const target = form.querySelector('[data-error-for="' + error.field + '"]');
        if (target && !target.textContent) {
          target.textContent = error.message;
          shownInline = true;
        }
      });
    }
    // Everything else (wrong password, email taken, rate limited...) goes in the banner.
    if (!shownInline) {
      setBox(form.querySelector('.form-error'), body.message || 'Something went wrong. Please try again.');
    }
  }

  document.querySelectorAll('form[data-auth-form]').forEach((form) => {
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      clearMessages(form);

      const submitButton = form.querySelector('button[type="submit"]');
      submitButton.disabled = true; // stops double submits

      const payload = Object.fromEntries(new FormData(form).entries());
      const method = (form.dataset.method || 'POST').toUpperCase();

      try {
        const response = await apiFetch(form.getAttribute('action'), {
          method,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const body = await readJson(response);

        if (response.ok) {
          if (form.dataset.successMessage) {
            setBox(form.querySelector('.form-success'), form.dataset.successMessage);
            if (form.hasAttribute('data-reset-on-success')) {
              form.reset();
            }
          } else {
            window.location.assign(form.dataset.redirect || '/');
          }
          return;
        }

        showErrors(form, body);
      } catch (err) {
        setBox(
          form.querySelector('.form-error'),
          'Network error. Please check your connection and try again.'
        );
      } finally {
        submitButton.disabled = false;
      }
    });
  });

  // ----- Log out (this device) -----
  const logoutButton = document.getElementById('logout-btn');
  if (logoutButton) {
    logoutButton.addEventListener('click', async () => {
      try {
        await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' });
      } finally {
        window.location.assign('/');
      }
    });
  }

  // ----- Log out of all devices -----
  const logoutAllButton = document.getElementById('logout-all-btn');
  if (logoutAllButton) {
    logoutAllButton.addEventListener('click', async () => {
      const errorBox = document.getElementById('logout-all-error');
      setBox(errorBox, '');
      logoutAllButton.disabled = true;

      try {
        const response = await apiFetch('/api/auth/logout-all', { method: 'POST' });
        if (response.ok) {
          window.location.assign('/login');
          return;
        }
        setBox(errorBox, 'Could not log out of all devices. Please try again.');
      } catch (err) {
        setBox(errorBox, 'Network error. Please try again.');
      } finally {
        logoutAllButton.disabled = false;
      }
    });
  }

  // ----- Resend verification email -----
  const resendButton = document.getElementById('resend-verification-btn');
  if (resendButton) {
    resendButton.addEventListener('click', async () => {
      const okBox = document.getElementById('verification-message');
      const errorBox = document.getElementById('verification-error');
      setBox(okBox, '');
      setBox(errorBox, '');
      resendButton.disabled = true;

      try {
        const response = await apiFetch('/api/auth/resend-verification', { method: 'POST' });
        const body = await readJson(response);
        if (response.ok) {
          setBox(okBox, body.message || 'Verification email sent.');
        } else {
          setBox(errorBox, body.message || 'Could not send the email. Please try again.');
        }
      } catch (err) {
        setBox(errorBox, 'Network error. Please try again.');
      } finally {
        resendButton.disabled = false;
      }
    });
  }
})();