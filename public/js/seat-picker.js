// The seat-selection page.
//
// Choosing seats is purely local: nothing is reserved until the customer presses Continue.
// Then POST /api/shows/:id/holds asks the server to lock them (all or nothing).
// Until real-time updates arrive in V2 the map refreshes every few seconds.
//
// Everything that comes from the database is inserted with textContent (never innerHTML).

(function () {
  'use strict';

  const root = document.getElementById('picker');
  if (!root) return;

  const apiFetch = window.CineReserve.apiFetch;
  const showId = root.dataset.showId;
  const loggedIn = root.dataset.loggedIn === 'true';
  const loginUrl = root.dataset.loginUrl;

  const mapEl = document.getElementById('seat-picker');
  const tiersEl = document.getElementById('price-tiers');
  const messageEl = document.getElementById('picker-message');
  const bannerEl = document.getElementById('hold-banner');
  const countEl = document.getElementById('selection-count');
  const labelsEl = document.getElementById('selection-labels');
  const totalEl = document.getElementById('selection-total');
  const continueBtn = document.getElementById('continue-btn');

  const priceFormat = new Intl.NumberFormat('en-IN', {
    style: 'currency', currency: 'INR', minimumFractionDigits: 0, maximumFractionDigits: 2,
  });
  const money = (paise) => priceFormat.format(paise / 100);

  let seats = [];
  let myHold = null;
  let showStatus = 'SCHEDULED';
  let maxSeats = 10;
  let loadedAt = performance.now(); // when `myHold.remainingSeconds` was true
  let firstLoad = true;
  let busy = false;
  const selected = new Set(); // showSeatIds (as strings)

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

  function setMessage(text, link) {
    messageEl.replaceChildren();
    if (!text) {
      messageEl.hidden = true;
      return;
    }
    messageEl.appendChild(document.createTextNode(text));
    if (link) {
      const anchor = el('a', null, link.label);
      anchor.href = link.href;
      anchor.style.marginLeft = '0.5rem';
      anchor.style.textDecoration = 'underline';
      messageEl.appendChild(anchor);
    }
    messageEl.hidden = false;
  }

  const labelOf = (seat) => seat.rowLabel + seat.seatNumber;
  const idOf = (seat) => String(seat.showSeatId);

  // A seat can be picked if it's free, or it's already part of MY current hold.
  const isSelectable = (seat) =>
    showStatus === 'SCHEDULED' && (seat.status === 'AVAILABLE' || seat.heldByViewer);

  function describe(seat) {
    if (selected.has(idOf(seat))) return 'selected';
    if (isSelectable(seat)) return 'available';
    if (seat.status === 'HELD') return 'held by someone else';
    if (seat.status === 'BOOKED') return 'sold';
    return 'unavailable';
  }

  // ------------------------------------------------------------------
  // Drawing
  // ------------------------------------------------------------------
  function renderMap() {
    mapEl.replaceChildren();
    if (seats.length === 0) {
      mapEl.appendChild(el('p', 'muted', 'This screen has no seats.'));
      return;
    }

    mapEl.appendChild(el('div', 'picker-screen', 'SCREEN'));

    const rows = new Map();
    seats.forEach((seat) => {
      if (!rows.has(seat.rowLabel)) rows.set(seat.rowLabel, []);
      rows.get(seat.rowLabel).push(seat);
    });
    const lastColumn = Math.max(...seats.map((seat) => seat.gridColumn));

    rows.forEach((rowSeats, label) => {
      const rowEl = el('div', 'picker-row');
      rowEl.style.gridTemplateColumns = `2rem repeat(${lastColumn}, 2rem)`;
      rowEl.appendChild(el('span', 'picker-label', label));

      rowSeats.forEach((seat) => {
        const isSelected = selected.has(idOf(seat));

        let state = 'blocked';
        if (isSelected) state = 'selected';
        else if (isSelectable(seat)) state = 'available';
        else if (seat.status === 'HELD') state = 'held';
        else if (seat.status === 'BOOKED') state = 'booked';

        const classes = ['pick-seat', state];
        if (seat.isAccessible) classes.push('accessible');

        const button = el('button', classes.join(' '), seat.isAccessible ? '♿' : String(seat.seatNumber));
        button.type = 'button';
        button.style.gridColumn = String(seat.gridColumn + 1); // column 1 holds the row label
        button.disabled = !isSelectable(seat);
        button.setAttribute('aria-pressed', String(isSelected));
        button.setAttribute(
          'aria-label',
          `Row ${seat.rowLabel}, seat ${seat.seatNumber}, ${seat.category}, ${money(seat.pricePaise)}, ${describe(seat)}`
        );
        button.title = `${labelOf(seat)} · ${seat.category} · ${money(seat.pricePaise)}`;

        if (isSelectable(seat)) {
          button.addEventListener('click', () => toggle(seat));
        }
        rowEl.appendChild(button);
      });

      mapEl.appendChild(rowEl);
    });
  }

  function renderTiers() {
    const tiers = new Map();
    seats.forEach((seat) => {
      if (!tiers.has(seat.category)) tiers.set(seat.category, seat.pricePaise);
    });
    tiersEl.textContent = [...tiers.entries()]
      .sort((a, b) => a[1] - b[1])
      .map(([category, price]) => `${category} ${money(price)}`)
      .join('  ·  ');
  }

  function updateBar() {
    const chosen = seats.filter((seat) => selected.has(idOf(seat)));
    const total = chosen.reduce((sum, seat) => sum + seat.pricePaise, 0);

    countEl.textContent =
      chosen.length === 0 ? 'No seats selected' : `${chosen.length} seat${chosen.length === 1 ? '' : 's'}`;
    labelsEl.textContent = chosen.map(labelOf).join(', ');
    totalEl.textContent = chosen.length === 0 ? '' : money(total);

    continueBtn.textContent = loggedIn ? 'Continue' : 'Log in to continue';
    continueBtn.disabled = busy || chosen.length === 0 || showStatus !== 'SCHEDULED';
  }

  // The "you already have seats on hold" banner, with its own ticking countdown.
  function renderBanner() {
    bannerEl.replaceChildren();
    if (!myHold) {
      bannerEl.hidden = true;
      return;
    }

    const text = el('span');
    bannerEl.appendChild(text);

    const link = el('a', null, myHold.bookingReference ? 'Continue to payment' : 'Go to checkout');
    link.href = '/checkout/' + encodeURIComponent(myHold.id);
    link.style.marginLeft = '0.75rem';
    link.style.textDecoration = 'underline';
    bannerEl.appendChild(link);
    bannerEl.hidden = false;

    bannerEl.dataset.ready = 'true';
    tickBanner();
  }

  function tickBanner() {
    if (!myHold || bannerEl.hidden) return;

    const left = Math.max(0, Math.round(myHold.remainingSeconds - (performance.now() - loadedAt) / 1000));
    const clock = Math.floor(left / 60) + ':' + String(left % 60).padStart(2, '0');

    bannerEl.firstChild.textContent = myHold.bookingReference
      ? `You have booking ${myHold.bookingReference} awaiting payment (${clock} left).`
      : `You are holding ${myHold.seatCount} seat${myHold.seatCount === 1 ? '' : 's'} (${money(myHold.totalPaise)}), ${clock} left.`;

    if (left <= 0) {
      load({ quiet: true }); // the hold ended: refresh everything
    }
  }

  function render() {
    renderTiers();
    renderMap();
    renderBanner();
    updateBar();
  }

  // ------------------------------------------------------------------
  // Choosing
  // ------------------------------------------------------------------
  function toggle(seat) {
    const id = idOf(seat);
    setMessage('');

    if (selected.has(id)) {
      selected.delete(id);
    } else {
      if (selected.size >= maxSeats) {
        setMessage(`You can select at most ${maxSeats} seats.`);
        return;
      }
      selected.add(id);
    }

    renderMap();
    updateBar();
  }

  // ------------------------------------------------------------------
  // Talking to the server
  // ------------------------------------------------------------------
  async function load(options) {
    try {
      const response = await fetch(`/api/shows/${encodeURIComponent(showId)}/seats`, {
        credentials: 'same-origin',
        cache: 'no-store',
      });
      const body = await readJson(response);
      if (!response.ok) throw new Error(body.message || 'Could not load the seats.');

      const data = body.data;
      seats = data.seats;
      myHold = data.myHold;
      showStatus = data.show.status;
      maxSeats = data.limits.maxSeats;
      loadedAt = performance.now();

      const byId = new Map(seats.map((seat) => [idOf(seat), seat]));

      if (firstLoad) {
        // Start from the seats this customer already holds, if any.
        seats.filter((seat) => seat.heldByViewer).forEach((seat) => selected.add(idOf(seat)));
        firstLoad = false;
      } else {
        // Drop anything in my selection that someone else took in the meantime.
        const lost = [];
        [...selected].forEach((id) => {
          const seat = byId.get(id);
          if (!seat || !isSelectable(seat)) {
            selected.delete(id);
            if (seat) lost.push(labelOf(seat));
          }
        });
        if (lost.length > 0) {
          setMessage(`${lost.join(', ')} ${lost.length === 1 ? 'was' : 'were'} just taken by someone else.`);
        }
      }

      if (showStatus !== 'SCHEDULED') {
        setMessage('This show is not available for booking.');
      }

      render();
    } catch (err) {
      if (!options || !options.quiet) {
        mapEl.replaceChildren(el('p', 'form-error', err.message));
      }
    }
  }

  async function onContinue() {
    if (!loggedIn) {
      window.location.assign(loginUrl);
      return;
    }
    if (busy || selected.size === 0) return;

    const ids = [...selected];

    // Exactly the seats I already hold? Go straight to checkout (no new 5-minute timer).
    if (myHold) {
      const mine = seats.filter((seat) => seat.heldByViewer).map(idOf);
      if (mine.length === ids.length && mine.every((id) => selected.has(id))) {
        window.location.assign('/checkout/' + encodeURIComponent(myHold.id));
        return;
      }
    }

    busy = true;
    setMessage('');
    updateBar();

    try {
      const response = await apiFetch(`/api/shows/${encodeURIComponent(showId)}/holds`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ showSeatIds: ids }),
      });
      const body = await readJson(response);

      if (response.ok) {
        window.location.assign('/checkout/' + encodeURIComponent(body.data.hold.id));
        return;
      }

      if (body.code === 'SEATS_UNAVAILABLE') {
        // Someone was faster. Remove exactly those seats and show the fresh map.
        (body.errors || []).forEach((error) => selected.delete(String(error.showSeatId)));
        setMessage(body.message);
        await load({ quiet: true });
      } else if (body.code === 'EMAIL_NOT_VERIFIED') {
        setMessage('Please verify your email address before booking.', { href: '/account', label: 'Open my account' });
      } else if (body.code === 'BOOKING_IN_PROGRESS' && myHold) {
        setMessage(body.message, { href: '/checkout/' + encodeURIComponent(myHold.id), label: 'Continue to payment' });
      } else if (response.status === 401) {
        window.location.assign(loginUrl);
      } else {
        setMessage(body.message || 'Could not reserve those seats. Please try again.');
      }
    } catch (err) {
      setMessage('Network error. Please check your connection and try again.');
    } finally {
      busy = false;
      updateBar();
    }
  }

  continueBtn.addEventListener('click', onContinue);

  // Keep the map fresh while the tab is visible (replaced by live updates in V2).
  setInterval(() => {
    if (!document.hidden && !busy) load({ quiet: true });
  }, 8000);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && !busy) load({ quiet: true });
  });
  setInterval(tickBanner, 1000);

  load();
})();