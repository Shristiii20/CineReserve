// Client-side behaviour for the login/register forms and the logout button.
// Our Content-Security-Policy blocks inline scripts, so this lives in its own file.

(function () {
  'use strict';

  async function postJson(url, payload) {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin', // send/receive the auth cookie
      body: JSON.stringify(payload),
    });

    let body = {};
    try {
      body = await response.json();
    } catch (err) {
      // Response was not JSON; leave body empty.
    }
    return { ok: response.ok, status: response.status, body };
  }

  function clearErrors(form) {
    const banner = form.querySelector('.form-error');
    banner.hidden = true;
    banner.textContent = '';
    form.querySelectorAll('[data-error-for]').forEach((el) => {
      el.textContent = '';
    });
  }

  function showBanner(form, message) {
    const banner = form.querySelector('.form-error');
    banner.textContent = message;
    banner.hidden = false;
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
    // Everything else (wrong password, email taken...) goes in the banner.
    if (!shownInline) {
      showBanner(form, body.message || 'Something went wrong. Please try again.');
    }
  }

  document.querySelectorAll('form[data-auth-form]').forEach((form) => {
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      clearErrors(form);

      const submitButton = form.querySelector('button[type="submit"]');
      submitButton.disabled = true; // stops double submits

      const payload = Object.fromEntries(new FormData(form).entries());

      try {
        const result = await postJson(form.getAttribute('action'), payload);
        if (result.ok) {
          window.location.assign(form.dataset.redirect || '/');
          return;
        }
        showErrors(form, result.body);
      } catch (err) {
        showBanner(form, 'Network error. Please check your connection and try again.');
      } finally {
        submitButton.disabled = false;
      }
    });
  });

  const logoutButton = document.getElementById('logout-btn');
  if (logoutButton) {
    logoutButton.addEventListener('click', async () => {
      try {
        await postJson('/api/auth/logout', {});
      } finally {
        window.location.assign('/');
      }
    });
  }
})();