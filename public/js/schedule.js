// Browser behaviour for the schedule page: the "schedule a show" form (with a live summary
// of when the show ends), and the reschedule / cancel buttons.

(function () {
  'use strict';

  const apiFetch = window.CineReserve.apiFetch;

  async function readJson(response) {
    try {
      return await response.json();
    } catch (err) {
      return {};
    }
  }

  function setBox(box, text) {
    if (!box) return;
    box.textContent = text || '';
    box.hidden = !text;
  }

  // ------------------------------------------------------------------
  // Schedule a show
  // ------------------------------------------------------------------
  const form = document.getElementById('show-form');

  if (form) {
    const movies = JSON.parse(form.dataset.movies); // [{ id, title, durationMinutes, languages: [...] }]
    const el = form.elements;
    const summaryEl = document.getElementById('show-summary');

    function formatMinutes(total) {
      const dayOffset = Math.floor(total / 1440);
      const minuteOfDay = total % 1440;
      const hours24 = Math.floor(minuteOfDay / 60);
      const minutes = minuteOfDay % 60;
      const hours12 = hours24 % 12 || 12;
      const suffix = hours24 < 12 ? 'AM' : 'PM';
      return hours12 + ':' + String(minutes).padStart(2, '0') + ' ' + suffix + (dayOffset > 0 ? ' (next day)' : '');
    }

    // Mirrors the server's calculation so the owner sees the timing before saving.
    // The server recalculates everything and is the source of truth.
    function updateSummary() {
      const movie = movies.find((item) => String(item.id) === el.movieId.value);
      const screenOption = el.screenId.selectedOptions[0];
      const time = el.time.value;

      if (!movie || !screenOption || !time) {
        summaryEl.textContent = '';
        return;
      }

      const interval = Number(el.intervalMinutes.value) || 0;
      const cleaning = Number(screenOption.dataset.cleaning) || 0;
      const [hours, minutes] = time.split(':').map(Number);

      const start = hours * 60 + minutes;
      const end = start + movie.durationMinutes + interval;
      const free = end + cleaning;

      summaryEl.textContent =
        'The movie runs ' + movie.durationMinutes + ' min. Show ends at ' + formatMinutes(end) +
        '. Screen is free again at ' + formatMinutes(free) + ' (after ' + cleaning + ' min cleaning).';
    }

    function fillLanguages() {
      const movie = movies.find((item) => String(item.id) === el.movieId.value);
      el.language.replaceChildren();

      (movie ? movie.languages : []).forEach((name) => {
        const option = document.createElement('option');
        option.value = name;
        option.textContent = name;
        el.language.appendChild(option);
      });
      updateSummary();
    }

    el.movieId.addEventListener('change', fillLanguages);
    ['screenId', 'time', 'intervalMinutes'].forEach((name) => el[name].addEventListener('input', updateSummary));
    fillLanguages();

    function clearMessages() {
      setBox(form.querySelector('.form-error'), '');
      form.querySelectorAll('[data-error-for]').forEach((node) => {
        node.textContent = '';
      });
    }

    function showErrors(body) {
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
      if (!shownInline) {
        setBox(form.querySelector('.form-error'), body.message || 'Something went wrong. Please try again.');
      }
    }

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      clearMessages();

      const submitButton = form.querySelector('button[type="submit"]');
      submitButton.disabled = true;

      // Only the price boxes the owner filled in are sent.
      const prices = {};
      form.querySelectorAll('[data-price-category]').forEach((input) => {
        if (input.value !== '') prices[input.dataset.priceCategory] = Number(input.value);
      });

      try {
        const response = await apiFetch('/api/owner/shows', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            screenId: el.screenId.value,
            movieId: el.movieId.value,
            language: el.language.value,
            date: el.date.value,
            time: el.time.value,
            intervalMinutes: el.intervalMinutes.value,
            prices,
          }),
        });
        const body = await readJson(response);

        if (!response.ok) {
          showErrors(body);
          return;
        }

        // Reload the day view for the date the show was scheduled on.
        window.location.assign(
          '/owner/theatres/' + encodeURIComponent(form.dataset.theatreId) + '/schedule?date=' + encodeURIComponent(el.date.value)
        );
      } catch (err) {
        setBox(form.querySelector('.form-error'), 'Network error. Please try again.');
      } finally {
        submitButton.disabled = false;
      }
    });
  }

  // ------------------------------------------------------------------
  // Reschedule and cancel
  // ------------------------------------------------------------------
  const messageBox = document.getElementById('schedule-message');

  async function callAndReload(url, method, body, button) {
    setBox(messageBox, '');
    button.disabled = true;

    try {
      const response = await apiFetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });

      if (response.ok) {
        window.location.reload();
        return;
      }

      const data = await readJson(response);
      setBox(messageBox, data.message || 'That did not work. Please try again.');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      setBox(messageBox, 'Network error. Please try again.');
    } finally {
      button.disabled = false;
    }
  }

  document.querySelectorAll('.js-reschedule').forEach((button) => {
    button.addEventListener('click', () => {
      const answer = window.prompt(
        'New start for "' + button.dataset.title + '" (India time), as YYYY-MM-DD HH:MM:',
        button.dataset.current
      );
      if (answer === null) return;

      const match = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})$/.exec(answer.trim());
      if (!match) {
        setBox(messageBox, 'Use the format YYYY-MM-DD HH:MM, for example 2026-12-25 14:30.');
        return;
      }

      callAndReload(
        '/api/owner/shows/' + encodeURIComponent(button.dataset.id) + '/reschedule',
        'PATCH',
        { date: match[1], time: match[2] },
        button
      );
    });
  });

  document.querySelectorAll('.js-cancel-show').forEach((button) => {
    button.addEventListener('click', () => {
      if (!window.confirm('Cancel the show "' + button.dataset.title + '"? This cannot be undone.')) return;

      const reason = window.prompt('Reason (optional):');
      if (reason === null) return;

      callAndReload('/api/owner/shows/' + encodeURIComponent(button.dataset.id) + '/cancel', 'POST', { reason }, button);
    });
  });
})();