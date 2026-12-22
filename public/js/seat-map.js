// Draws a seat map into a container. Used by the layout preview (read-only) and by the
// seat editor (clickable).
//
//   CineReserve.renderSeatMap(container, seats, { onSeatClick, changedIds })
//
// Each seat: { id?, rowLabel, seatNumber, gridColumn, category, isActive, isAccessible }
// Seats are positioned by their gridColumn, so an aisle is simply an empty column.

(function (global) {
  'use strict';

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function renderSeatMap(container, seats, options) {
    const settings = options || {};
    container.replaceChildren();

    if (seats.length === 0) {
      container.appendChild(el('p', 'muted', 'No seats to show.'));
      return;
    }

    container.appendChild(el('div', 'screen-bar', 'SCREEN'));

    // Group seats by row, keeping the order they arrive in.
    const rows = new Map();
    seats.forEach((seat) => {
      if (!rows.has(seat.rowLabel)) rows.set(seat.rowLabel, []);
      rows.get(seat.rowLabel).push(seat);
    });

    const lastColumn = Math.max(...seats.map((seat) => seat.gridColumn));

    rows.forEach((rowSeats, label) => {
      const rowEl = el('div', 'seat-row');
      rowEl.style.gridTemplateColumns = `2rem repeat(${lastColumn}, 1.9rem)`;
      rowEl.appendChild(el('span', 'row-label', label));

      rowSeats.forEach((seat) => {
        const classes = ['seat', 'cat-' + seat.category.toLowerCase()];
        if (!seat.isActive) classes.push('disabled');
        if (seat.isAccessible) classes.push('accessible');
        if (settings.changedIds && settings.changedIds.has(String(seat.id))) classes.push('changed');

        const button = el('button', classes.join(' '), seat.isAccessible ? '♿' : String(seat.seatNumber));
        button.type = 'button';
        button.style.gridColumn = String(seat.gridColumn + 1); // column 1 holds the row label
        button.title =
          `${seat.rowLabel}${seat.seatNumber} · ${seat.category}` +
          (seat.isAccessible ? ' · accessible' : '') +
          (seat.isActive ? '' : ' · disabled');

        if (settings.onSeatClick) {
          button.addEventListener('click', () => settings.onSeatClick(seat));
        } else {
          button.disabled = true; // read-only preview
        }

        rowEl.appendChild(button);
      });

      container.appendChild(rowEl);
    });
  }

  global.CineReserve = Object.assign(global.CineReserve || {}, { renderSeatMap });
})(window);