// The checkout page: a countdown, and the buttons for each stage.
//
// The countdown uses the SECONDS REMAINING that the server calculated with ITS clock, then
// counts down with performance.now() (a clock that can't be changed). So a customer whose
// computer clock is wrong still sees the true time left.

(function () {
  'use strict';

  const root = document.getElementById('checkout');
  if (!root) return;

  const apiFetch = window.CineReserve.apiFetch;
  const holdId = root.dataset.holdId;
  const showId = root.dataset.showId;
  const reference = root.dataset.bookingReference;
  const messageEl = document.getElementById('checkout-message');
  const countdownEl = document.getElementById('countdown');

  function setMessage(text) {
    messageEl.textContent = text || '';
    messageEl.hidden = !text;
  }

  async function readJson(response) {
    try {
      return await response.json();
    } catch (err) {
      return {};
    }
  }

  // ------------------------------------------------------------------
  // Countdown (only rendered while the reservation is live)
  // ------------------------------------------------------------------
  if (countdownEl) {
    const startRemaining = Number(countdownEl.dataset.remaining);
    const startedAt = performance.now();

    const timer = setInterval(() => {
      const left = Math.max(0, Math.round(startRemaining - (performance.now() - startedAt) / 1000));
      countdownEl.textContent = Math.floor(left / 60) + ':' + String(left % 60).padStart(2, '0');
      countdownEl.classList.toggle('urgent', left <= 60);

      if (left <= 0) {
        clearInterval(timer);
        // Reload: the server now renders the "reservation has ended" view.
        window.setTimeout(() => window.location.reload(), 800);
      }
    }, 1000);

    // If the reservation ends elsewhere (another tab, the sweeper), notice within 15 seconds.
    setInterval(async () => {
      try {
        const response = await apiFetch('/api/holds/' + encodeURIComponent(holdId));
        const body = await readJson(response);
        if (response.ok && body.data.hold.status !== 'ACTIVE') {
          window.location.reload();
        }
      } catch (err) {
        // transient network problem: try again on the next tick
      }
    }, 15000);
  }

  // ------------------------------------------------------------------
  // Buttons
  // ------------------------------------------------------------------
  function failed(body) {
    if (body.code === 'HOLD_EXPIRED') {
      window.location.reload(); // shows the "ended" view
      return;
    }
    setMessage(body.message || 'Something went wrong. Please try again.');
  }

  async function handle(button) {
    const action = button.dataset.action;
    setMessage('');
    button.disabled = true;

    try {
      if (action === 'create-booking') {
        const response = await apiFetch('/api/bookings', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ holdId }),
        });
        const body = await readJson(response);
        if (response.ok) {
          window.location.reload(); // the page now shows the booking awaiting payment
          return;
        }
        failed(body);
      } else if (action === 'pay') {
        const response = await apiFetch('/api/bookings/' + encodeURIComponent(reference) + '/simulate-payment', {
          method: 'POST',
        });
        const body = await readJson(response);
        if (response.ok) {
          window.location.assign('/bookings/' + encodeURIComponent(reference) + '?confirmed=1');
          return;
        }
        failed(body);
      } else if (action === 'release') {
        const response = await apiFetch('/api/holds/' + encodeURIComponent(holdId), { method: 'DELETE' });
        if (response.ok) {
          window.location.assign('/shows/' + encodeURIComponent(showId));
          return;
        }
        failed(await readJson(response));
      }
    } catch (err) {
      setMessage('Network error. Please try again.');
    } finally {
      button.disabled = false;
    }
  }

  document.querySelectorAll('[data-action]').forEach((button) => {
    button.addEventListener('click', () => handle(button));
  });
})();