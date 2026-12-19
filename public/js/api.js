// A fetch() wrapper for calling OUR API from the browser.
//
// If a request fails because the access token EXPIRED, it silently calls
// /api/auth/refresh once and retries the original request. The seat-booking pages
// will use this for every API call.
//
// Usage:  const response = await CineReserve.apiFetch('/api/auth/me');

(function (global) {
  'use strict';

  // "Single flight": if five requests hit an expired token together, they all wait for
  // ONE refresh call instead of each trying to rotate the same token.
  let refreshPromise = null;

  function refreshSession() {
    if (!refreshPromise) {
      refreshPromise = fetch('/api/auth/refresh', { method: 'POST', credentials: 'same-origin' })
        .then(async (response) => {
          if (response.ok) return 'ok';
          let body = {};
          try {
            body = await response.json();
          } catch (err) {
            // not JSON
          }
          return body.code === 'REFRESH_RACE' ? 'race' : 'failed';
        })
        .finally(() => {
          refreshPromise = null;
        });
    }
    return refreshPromise;
  }

  async function apiFetch(url, options = {}) {
    const request = { credentials: 'same-origin', ...options };

    const response = await fetch(url, request);
    if (response.status !== 401) return response;

    // Only an EXPIRED token is worth refreshing. Other 401s (not logged in, revoked)
    // are passed straight back to the caller.
    let body = {};
    try {
      body = await response.clone().json();
    } catch (err) {
      // not JSON
    }
    if (body.code !== 'TOKEN_EXPIRED') return response;

    const outcome = await refreshSession();
    if (outcome === 'failed') return response; // caller sees the original 401

    // Another tab rotated the token a split second ago; give its cookies a moment to land.
    if (outcome === 'race') {
      await new Promise((resolve) => setTimeout(resolve, 300));
    }

    return fetch(url, request); // retry once with the fresh cookies
  }

  global.CineReserve = Object.assign(global.CineReserve || {}, { apiFetch });
})(window);