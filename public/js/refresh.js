// Runs on /session/refresh. Renews the session, then sends the user to where they were
// going. If renewing fails, the user is sent to the login page instead.

(function () {
  'use strict';

  const root = document.getElementById('refresh-root');
  if (!root) return;

  const destination = root.dataset.redirect || '/';
  const loginUrl = '/login?next=' + encodeURIComponent(destination);

  // Loop guard: if we were here a moment ago and still ended up here again, something
  // is wrong. Stop and ask the user to log in instead of bouncing forever.
  const KEY = 'cinereserve:lastRefreshAttempt';
  const lastAttempt = Number(sessionStorage.getItem(KEY) || 0);
  if (Date.now() - lastAttempt < 3000) {
    window.location.replace(loginUrl);
    return;
  }
  sessionStorage.setItem(KEY, String(Date.now()));

  fetch('/api/auth/refresh', { method: 'POST', credentials: 'same-origin' })
    .then((response) => {
      // 409 means another tab refreshed at the same moment; the new cookies are already set.
      if (response.ok || response.status === 409) {
        window.location.replace(destination);
      } else {
        window.location.replace(loginUrl);
      }
    })
    .catch(() => {
      document.getElementById('refresh-fallback').hidden = false;
    });
})();