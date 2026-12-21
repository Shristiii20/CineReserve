// Browser behaviour for the admin pages: movie form, poster upload, archive/restore,
// and theatre approve/reject. Loaded only on admin pages.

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

  function clearMessages(form) {
    setBox(form.querySelector('.form-error'), '');
    setBox(form.querySelector('.form-success'), '');
    form.querySelectorAll('[data-error-for]').forEach((el) => {
      el.textContent = '';
    });
  }

  // Field errors go under the matching input; anything else goes in the banner.
  // Names like "castCrew.0.name" are matched on their first part ("castCrew").
  function showErrors(form, body) {
    let shownInline = false;
    if (Array.isArray(body.errors)) {
      body.errors.forEach((error) => {
        const field = String(error.field || '').split('.')[0];
        const target = form.querySelector('[data-error-for="' + field + '"]');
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

  // ------------------------------------------------------------------
  // Movie form (create and edit)
  // ------------------------------------------------------------------
  const movieForm = document.getElementById('movie-form');

  if (movieForm) {
    const checkedValues = (name) =>
      Array.from(movieForm.querySelectorAll('input[name="' + name + '"]:checked')).map((input) => input.value);

    // "Name | Role" lines become [{ name, role }]. A line without a role defaults to "Cast".
    function parseCastCrew(text) {
      return text
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => {
          const parts = line.split('|');
          return { name: parts[0].trim(), role: parts.slice(1).join('|').trim() || 'Cast' };
        });
    }

    function buildPayload() {
      const el = movieForm.elements;
      return {
        title: el.title.value,
        description: el.description.value,
        durationMinutes: el.durationMinutes.value,
        releaseDate: el.releaseDate.value,
        certification: el.certification.value,
        status: el.status.value,
        posterUrl: el.posterUrl.value,
        trailerUrl: el.trailerUrl.value,
        genres: checkedValues('genres'),
        languages: checkedValues('languages'),
        castCrew: parseCastCrew(el.castCrew.value),
      };
    }

    movieForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      clearMessages(movieForm);

      const isEdit = movieForm.dataset.mode === 'edit';
      const submitButton = movieForm.querySelector('button[type="submit"]');
      submitButton.disabled = true;

      try {
        const url = isEdit
          ? '/api/admin/movies/' + encodeURIComponent(movieForm.dataset.movieId)
          : '/api/admin/movies';

        const response = await apiFetch(url, {
          method: isEdit ? 'PATCH' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(buildPayload()),
        });
        const body = await readJson(response);

        if (!response.ok) {
          showErrors(movieForm, body);
          return;
        }

        if (isEdit) {
          setBox(movieForm.querySelector('.form-success'), 'Changes saved.');
          window.scrollTo({ top: 0, behavior: 'smooth' });
        } else {
          // Send the admin to the edit page so they can upload a poster next.
          window.location.assign('/admin/movies/' + encodeURIComponent(body.data.movie.id) + '/edit?created=1');
        }
      } catch (err) {
        setBox(movieForm.querySelector('.form-error'), 'Network error. Please try again.');
      } finally {
        submitButton.disabled = false;
      }
    });
  }

  // ------------------------------------------------------------------
  // Poster upload
  // ------------------------------------------------------------------
  const posterForm = document.getElementById('poster-form');

  if (posterForm) {
    posterForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      clearMessages(posterForm);

      const file = posterForm.elements.poster.files[0];
      if (!file) {
        setBox(posterForm.querySelector('.form-error'), 'Choose an image first.');
        return;
      }

      const submitButton = posterForm.querySelector('button[type="submit"]');
      submitButton.disabled = true;

      try {
        // FormData sets the multipart Content-Type (with its boundary) automatically,
        // so we must NOT set a Content-Type header ourselves.
        const data = new FormData();
        data.append('poster', file);

        const response = await apiFetch(
          '/api/admin/movies/' + encodeURIComponent(posterForm.dataset.movieId) + '/poster',
          { method: 'POST', body: data }
        );
        const body = await readJson(response);

        if (!response.ok) {
          showErrors(posterForm, body);
          return;
        }

        const preview = document.getElementById('poster-preview');
        preview.src = body.data.posterUrl + '?t=' + Date.now(); // bypass the browser cache
        preview.hidden = false;
        document.getElementById('poster-placeholder').hidden = true;
        document.getElementById('posterUrl').value = body.data.posterUrl;
        posterForm.reset();
        setBox(posterForm.querySelector('.form-success'), 'Poster uploaded.');
      } catch (err) {
        setBox(posterForm.querySelector('.form-error'), 'Network error. Please try again.');
      } finally {
        submitButton.disabled = false;
      }
    });
  }

  // ------------------------------------------------------------------
  // Shared helper for the list pages
  // ------------------------------------------------------------------
  const messageBox = document.getElementById('admin-message');

  async function callAndReload(url, method, body, button) {
    setBox(messageBox, '');
    button.disabled = true;

    try {
      const response = await apiFetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body || {}),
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

  // ------------------------------------------------------------------
  // Archive / restore a movie
  // ------------------------------------------------------------------
  document.querySelectorAll('.js-movie-status').forEach((button) => {
    button.addEventListener('click', () => {
      const archiving = button.dataset.status === 'ARCHIVED';

      if (archiving && !window.confirm('Archive "' + button.dataset.title + '"? Customers will no longer see it.')) {
        return;
      }

      let status = button.dataset.status;
      if (status === 'RESTORE') {
        // Already released -> back to "now showing"; not released yet -> "upcoming".
        const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }); // YYYY-MM-DD
        status = button.dataset.release <= today ? 'NOW_SHOWING' : 'UPCOMING';
      }

      callAndReload('/api/admin/movies/' + encodeURIComponent(button.dataset.id), 'PATCH', { status }, button);
    });
  });

  // ------------------------------------------------------------------
  // Approve / reject a theatre
  // ------------------------------------------------------------------
  document.querySelectorAll('.js-theatre-action').forEach((button) => {
    button.addEventListener('click', () => {
      const base = '/api/admin/theatres/' + encodeURIComponent(button.dataset.id);

      if (button.dataset.action === 'approve') {
        callAndReload(base + '/approve', 'PATCH', {}, button);
        return;
      }

      const reason = window.prompt('Reason for rejecting "' + button.dataset.name + '" (optional):');
      if (reason === null) return; // the admin pressed Cancel
      callAndReload(base + '/reject', 'PATCH', { reason }, button);
    });
  });
})();