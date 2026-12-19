// Behaviour for the movie detail page: showtimes, watchlist button and reviews.
// Everything that comes from the database is inserted with textContent (never innerHTML),
// so a theatre called "<script>..." would be shown as text, not executed.

(function () {
  'use strict';

  const apiFetch = window.CineReserve.apiFetch;

  const timeFormat = new Intl.DateTimeFormat('en-IN', {
    hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata',
  });
  const dayFormat = new Intl.DateTimeFormat('en-IN', {
    weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata',
  });
  const priceFormat = new Intl.NumberFormat('en-IN', {
    style: 'currency', currency: 'INR', minimumFractionDigits: 0, maximumFractionDigits: 2,
  });

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  async function readJson(response) {
    try {
      return await response.json();
    } catch (err) {
      return {};
    }
  }

  // ------------------------------------------------------------------
  // Showtimes
  // ------------------------------------------------------------------
  const section = document.getElementById('showtimes');
  const list = document.getElementById('showtimes-list');

  if (section && list) {
    const movieId = section.dataset.movieId;
    const cityEl = document.getElementById('show-city');
    const formatEl = document.getElementById('show-format');
    const languageEl = document.getElementById('show-language');
    const chipsEl = document.getElementById('date-chips');
    let latestRequest = 0; // guards against slow responses arriving out of order

    function renderDates(days, selected) {
      chipsEl.replaceChildren();
      days.forEach((day) => {
        // Noon IST keeps the date stable in every timezone.
        const label = dayFormat.format(new Date(`${day}T12:00:00+05:30`));
        const chip = el('button', 'chip' + (day === selected ? ' active' : ''), label);
        chip.type = 'button';
        chip.setAttribute('aria-pressed', String(day === selected));
        chip.addEventListener('click', () => load(day));
        chipsEl.appendChild(chip);
      });
    }

    function renderShow(show) {
      const soldOut = show.availableSeats === 0;
      const fillingFast = !soldOut && show.totalSeats > 0 && show.availableSeats / show.totalSeats < 0.25;

      // Seat selection arrives in Step 5; sold-out shows get no link at all.
      const slot = el('a', 'show-slot' + (soldOut ? ' sold-out' : fillingFast ? ' fast' : ''));
      if (!soldOut) slot.href = `/shows/${encodeURIComponent(show.id)}`;

      slot.appendChild(el('div', 'time', timeFormat.format(new Date(show.startTime))));
      slot.appendChild(el('div', 'small muted', `${show.format.replace('_', ' ')} · ${show.language} · ${show.screen}`));
      slot.appendChild(
        el('div', 'small', soldOut ? 'Sold out' : `${show.availableSeats} seats left · from ${priceFormat.format(show.minPricePaise / 100)}`)
      );
      return slot;
    }

    function renderTheatres(theatres) {
      list.replaceChildren();

      if (theatres.length === 0) {
        list.appendChild(el('p', 'muted', 'No shows match these filters.'));
        return;
      }

      theatres.forEach((theatre) => {
        const card = el('div', 'theatre-card');
        card.appendChild(el('h3', null, theatre.name));
        card.appendChild(el('p', 'muted small', `${theatre.address}`));
        if (theatre.amenities && theatre.amenities.length > 0) {
          card.appendChild(el('p', 'muted small', theatre.amenities.join(' · ')));
        }

        const slots = el('div', 'show-slots');
        theatre.shows.forEach((show) => slots.appendChild(renderShow(show)));
        card.appendChild(slots);
        list.appendChild(card);
      });
    }

    // `date` is only passed when the user clicks a date chip. Changing any other filter
    // lets the server pick the first day that has shows.
    async function load(date) {
      const mine = ++latestRequest;

      const params = new URLSearchParams();
      if (cityEl.value) params.set('city', cityEl.value);
      if (formatEl.value) params.set('format', formatEl.value);
      if (languageEl.value) params.set('language', languageEl.value);
      if (date) params.set('date', date);

      list.replaceChildren(el('p', 'muted', 'Loading showtimes…'));

      try {
        const response = await apiFetch(`/api/movies/${encodeURIComponent(movieId)}/shows?${params.toString()}`);
        const body = await readJson(response);
        if (mine !== latestRequest) return; // a newer request is already in flight

        if (!response.ok) {
          throw new Error(body.message || 'Could not load showtimes.');
        }

        renderDates(body.data.availableDates, body.data.date);
        renderTheatres(body.data.theatres);
      } catch (err) {
        if (mine !== latestRequest) return;
        list.replaceChildren(el('div', 'form-error', err.message));
      }
    }

    [cityEl, formatEl, languageEl].forEach((select) => select.addEventListener('change', () => load()));
    load();
  }

  // ------------------------------------------------------------------
  // Watchlist button
  // ------------------------------------------------------------------
  const watchlistButton = document.getElementById('watchlist-btn');
  if (watchlistButton) {
    const errorBox = document.getElementById('watchlist-error');

    watchlistButton.addEventListener('click', async () => {
      const inList = watchlistButton.dataset.inWatchlist === 'true';
      errorBox.textContent = '';
      watchlistButton.disabled = true;

      try {
        const response = await apiFetch(`/api/watchlist/${encodeURIComponent(watchlistButton.dataset.movieId)}`, {
          method: inList ? 'DELETE' : 'POST',
        });
        const body = await readJson(response);

        if (!response.ok) {
          errorBox.textContent = body.message || 'Could not update your watchlist.';
          return;
        }

        const nowInList = !inList;
        watchlistButton.dataset.inWatchlist = String(nowInList);
        watchlistButton.textContent = nowInList ? '♥ In your watchlist' : '＋ Add to watchlist';
      } catch (err) {
        errorBox.textContent = 'Network error. Please try again.';
      } finally {
        watchlistButton.disabled = false;
      }
    });
  }

  // ------------------------------------------------------------------
  // Reviews
  // ------------------------------------------------------------------
  const reviewForm = document.getElementById('review-form');
  if (reviewForm) {
    const errorBox = reviewForm.querySelector('.form-error');

    function showError(message) {
      errorBox.textContent = message;
      errorBox.hidden = !message;
    }

    reviewForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      showError('');

      const submitButton = reviewForm.querySelector('button[type="submit"]');
      submitButton.disabled = true;

      try {
        const response = await apiFetch(`/api/movies/${encodeURIComponent(reviewForm.dataset.movieId)}/reviews`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            rating: reviewForm.elements.rating.value,
            review: reviewForm.elements.review.value,
          }),
        });
        const body = await readJson(response);

        if (response.ok) {
          window.location.reload(); // the new average and review list come from the server
          return;
        }
        showError(body.message || 'Could not save your review.');
      } catch (err) {
        showError('Network error. Please try again.');
      } finally {
        submitButton.disabled = false;
      }
    });

    const deleteButton = document.getElementById('delete-review-btn');
    if (deleteButton) {
      deleteButton.addEventListener('click', async () => {
        showError('');
        deleteButton.disabled = true;

        try {
          const response = await apiFetch(`/api/movies/${encodeURIComponent(deleteButton.dataset.movieId)}/reviews/me`, {
            method: 'DELETE',
          });
          if (response.ok) {
            window.location.reload();
            return;
          }
          const body = await readJson(response);
          showError(body.message || 'Could not delete your review.');
        } catch (err) {
          showError('Network error. Please try again.');
        } finally {
          deleteButton.disabled = false;
        }
      });
    }
  }
})();