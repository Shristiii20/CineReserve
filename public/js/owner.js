// Browser behaviour for the theatre-owner pages: theatre form, screen creation with live
// layout preview, screen settings, and the seat editor.
// Database text is inserted with textContent only (never innerHTML).

(function () {
  'use strict';

  const apiFetch = window.CineReserve.apiFetch;
  const renderSeatMap = window.CineReserve.renderSeatMap;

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

  // "layout.rows" -> try "layout.rows", then "rows", then "layout".
  function findErrorTarget(form, field) {
    const parts = String(field || '').split('.');
    const candidates = [field, parts[parts.length - 1], parts[0]];
    for (const name of candidates) {
      const target = form.querySelector('[data-error-for="' + name + '"]');
      if (target) return target;
    }
    return null;
  }

  function showErrors(form, body) {
    let shownInline = false;
    if (Array.isArray(body.errors)) {
      body.errors.forEach((error) => {
        const target = findErrorTarget(form, error.field);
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

  // Sends JSON, then lets the caller react to success. Handles the button + error display.
  async function submitJson(form, { url, method, payload, onSuccess }) {
    clearMessages(form);
    const button = form.querySelector('button[type="submit"]');
    button.disabled = true;

    try {
      const response = await apiFetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const body = await readJson(response);

      if (!response.ok) {
        showErrors(form, body);
        return;
      }
      onSuccess(body);
    } catch (err) {
      setBox(form.querySelector('.form-error'), 'Network error. Please try again.');
    } finally {
      button.disabled = false;
    }
  }

  // ------------------------------------------------------------------
  // Theatre form (register / edit)
  // ------------------------------------------------------------------
  const theatreForm = document.getElementById('theatre-form');

  if (theatreForm) {
    theatreForm.addEventListener('submit', (event) => {
      event.preventDefault();

      const el = theatreForm.elements;
      const isEdit = theatreForm.dataset.mode === 'edit';

      const payload = {
        name: el.name.value,
        address: el.address.value,
        amenities: el.amenities.value.split(',').map((item) => item.trim()).filter(Boolean),
        opensAt: el.opensAt.value,
        closesAt: el.closesAt.value,
      };
      if (!isEdit) payload.cityId = el.cityId.value;

      submitJson(theatreForm, {
        url: isEdit
          ? '/api/owner/theatres/' + encodeURIComponent(theatreForm.dataset.theatreId)
          : '/api/owner/theatres',
        method: isEdit ? 'PATCH' : 'POST',
        payload,
        onSuccess: (body) => {
          if (isEdit) {
            setBox(theatreForm.querySelector('.form-success'), 'Changes saved.');
            window.scrollTo({ top: 0, behavior: 'smooth' });
          } else {
            window.location.assign('/owner/theatres/' + encodeURIComponent(body.data.theatre.id) + '?created=1');
          }
        },
      });
    });
  }

  // ------------------------------------------------------------------
  // New screen: layout form with live preview
  // ------------------------------------------------------------------
  const screenForm = document.getElementById('screen-form');

  if (screenForm) {
    const blocksEl = document.getElementById('category-blocks');
    const previewEl = document.getElementById('preview');
    const infoEl = document.getElementById('preview-info');
    const categories = JSON.parse(blocksEl.dataset.categories); // ["Classic", "Premium", ...]
    const el = screenForm.elements;

    function addBlock(category, rows) {
      const row = document.createElement('div');
      row.className = 'block-row';

      const select = document.createElement('select');
      select.setAttribute('aria-label', 'Seat category');
      categories.forEach((name) => {
        const option = document.createElement('option');
        option.value = name;
        option.textContent = name;
        option.selected = name === category;
        select.appendChild(option);
      });

      const count = document.createElement('input');
      count.type = 'number';
      count.min = '1';
      count.max = '26';
      count.value = String(rows);
      count.setAttribute('aria-label', 'Rows in this block');

      const label = document.createElement('span');
      label.className = 'muted small';
      label.textContent = 'rows';

      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'link-button';
      remove.textContent = 'Remove';
      remove.addEventListener('click', () => {
        row.remove();
        updatePreview();
      });

      select.addEventListener('change', updatePreview);
      count.addEventListener('input', updatePreview);

      row.append(select, count, label, remove);
      blocksEl.appendChild(row);
    }

    function readBlocks() {
      return Array.from(blocksEl.querySelectorAll('.block-row')).map((row) => ({
        category: row.querySelector('select').value,
        rows: Number(row.querySelector('input').value) || 0,
      }));
    }

    function readAccessible() {
      return el.accessible.value
        .split(/[\s,]+/)
        .map((token) => token.trim().toUpperCase())
        .filter(Boolean);
    }

    // Mirrors the server's buildSeatLayout() so the owner sees the result before saving.
    // The server remains the source of truth and re-checks everything.
    function buildPreviewSeats(rows, seatsPerRow, aisleAfter, blocks, accessible) {
      const rowCategories = [];
      blocks.forEach((block) => {
        for (let i = 0; i < block.rows; i += 1) rowCategories.push(block.category);
      });

      const accessibleSet = new Set(accessible);
      const seats = [];

      for (let r = 0; r < rows; r += 1) {
        const rowLabel = String.fromCharCode(65 + r);
        for (let n = 1; n <= seatsPerRow; n += 1) {
          seats.push({
            id: rowLabel + n,
            rowLabel,
            seatNumber: n,
            gridColumn: aisleAfter > 0 && n > aisleAfter ? n + 1 : n,
            category: rowCategories[r] || 'Unassigned',
            isActive: true,
            isAccessible: accessibleSet.has(rowLabel + n),
          });
        }
      }
      return seats;
    }

    function updatePreview() {
      const rows = Number(el.rows.value);
      const seatsPerRow = Number(el.seatsPerRow.value);
      const aisleAfter = Number(el.aisleAfter.value) || 0;

      const valid =
        Number.isInteger(rows) && rows >= 1 && rows <= 26 &&
        Number.isInteger(seatsPerRow) && seatsPerRow >= 1 && seatsPerRow <= 40;

      if (!valid) {
        previewEl.replaceChildren();
        infoEl.textContent = 'Enter 1 to 26 rows and 1 to 40 seats per row to see a preview.';
        return;
      }

      const blocks = readBlocks();
      const seats = buildPreviewSeats(rows, seatsPerRow, aisleAfter, blocks, readAccessible());
      renderSeatMap(previewEl, seats);

      const blockRows = blocks.reduce((sum, block) => sum + block.rows, 0);
      infoEl.textContent =
        seats.length + ' seats.' +
        (blockRows !== rows
          ? ' Warning: category blocks add up to ' + blockRows + ' rows, but the layout has ' + rows + '.'
          : '');
    }

    // Sensible starting layout: 4 classic rows, 3 premium rows, 3 executive rows.
    const defaults = [['Classic', 4], ['Premium', 3], ['Executive', 3]];
    defaults.forEach(([name, rows]) => addBlock(categories.includes(name) ? name : categories[0], rows));

    document.getElementById('add-block-btn').addEventListener('click', () => {
      addBlock(categories[0], 1);
      updatePreview();
    });
    ['rows', 'seatsPerRow', 'aisleAfter', 'accessible'].forEach((name) => {
      el[name].addEventListener('input', updatePreview);
    });
    updatePreview();

    screenForm.addEventListener('submit', (event) => {
      event.preventDefault();

      submitJson(screenForm, {
        url: '/api/owner/theatres/' + encodeURIComponent(screenForm.dataset.theatreId) + '/screens',
        method: 'POST',
        payload: {
          name: el.name.value,
          format: el.format.value,
          cleaningMinutes: el.cleaningMinutes.value,
          layout: {
            rows: el.rows.value,
            seatsPerRow: el.seatsPerRow.value,
            aisleAfter: el.aisleAfter.value,
            categoryBlocks: readBlocks(),
            accessible: readAccessible(),
          },
        },
        onSuccess: (body) => {
          window.location.assign('/owner/screens/' + encodeURIComponent(body.data.screen.id));
        },
      });
    });
  }

  // ------------------------------------------------------------------
  // Screen settings
  // ------------------------------------------------------------------
  const settingsForm = document.getElementById('screen-settings-form');

  if (settingsForm) {
    settingsForm.addEventListener('submit', (event) => {
      event.preventDefault();
      const el = settingsForm.elements;

      submitJson(settingsForm, {
        url: '/api/owner/screens/' + encodeURIComponent(settingsForm.dataset.screenId),
        method: 'PATCH',
        payload: {
          name: el.name.value,
          format: el.format.value,
          cleaningMinutes: el.cleaningMinutes.value,
          isActive: el.isActive.checked,
        },
        onSuccess: () => {
          setBox(settingsForm.querySelector('.form-success'), 'Settings saved.');
        },
      });
    });
  }

  // ------------------------------------------------------------------
  // Seat editor
  // ------------------------------------------------------------------
  const mapEl = document.getElementById('seat-map');

  if (mapEl && mapEl.dataset.screenId) {
    const screenId = mapEl.dataset.screenId;
    const saveButton = document.getElementById('save-seats');
    const successBox = document.getElementById('seat-success');
    const errorBox = document.getElementById('seat-error');
    const summaryEl = document.getElementById('seat-summary');
    const changedEl = document.getElementById('changed-count');

    let seats = [];
    const changes = new Map(); // seat id -> { id, isActive, isAccessible } for seats edited so far

    const currentTool = () => (document.querySelector('input[name="tool"]:checked') || {}).value;

    function draw() {
      renderSeatMap(mapEl, seats, {
        onSeatClick: applyTool,
        changedIds: new Set(changes.keys()),
      });

      const active = seats.filter((seat) => seat.isActive).length;
      const accessible = seats.filter((seat) => seat.isAccessible).length;
      summaryEl.textContent =
        seats.length + ' seats: ' + active + ' in use, ' + (seats.length - active) + ' disabled, ' +
        accessible + ' accessible.';

      saveButton.disabled = changes.size === 0;
      changedEl.textContent = changes.size > 0 ? changes.size + ' unsaved change' + (changes.size === 1 ? '' : 's') : '';
    }

    function applyTool(seat) {
      const tool = currentTool();
      if (tool === 'disable') seat.isActive = false;
      else if (tool === 'enable') seat.isActive = true;
      else if (tool === 'access-on') seat.isAccessible = true;
      else if (tool === 'access-off') seat.isAccessible = false;
      else return;

      changes.set(String(seat.id), {
        id: String(seat.id),
        isActive: seat.isActive,
        isAccessible: seat.isAccessible,
      });
      draw();
    }

    async function load() {
      try {
        const response = await apiFetch('/api/owner/screens/' + encodeURIComponent(screenId));
        const body = await readJson(response);
        if (!response.ok) throw new Error(body.message || 'Could not load the seats.');

        seats = body.data.screen.seats;
        changes.clear();
        draw();
      } catch (err) {
        mapEl.replaceChildren();
        setBox(errorBox, err.message);
      }
    }

    saveButton.addEventListener('click', async () => {
      setBox(successBox, '');
      setBox(errorBox, '');
      saveButton.disabled = true;

      try {
        const response = await apiFetch('/api/owner/screens/' + encodeURIComponent(screenId) + '/seats', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ seats: Array.from(changes.values()) }),
        });
        const body = await readJson(response);

        if (!response.ok) {
          setBox(errorBox, body.message || 'Could not save the changes.');
          saveButton.disabled = false;
          return;
        }

        const d = body.data;
        setBox(
          successBox,
          'Saved. ' + d.disabled + ' disabled, ' + d.enabled + ' enabled. ' +
            d.blockedShowSeats + ' seat(s) blocked and ' + d.unblockedShowSeats + ' released in upcoming shows.'
        );
        await load(); // show the saved state from the server
      } catch (err) {
        setBox(errorBox, 'Network error. Please try again.');
        saveButton.disabled = false;
      }
    });

    load();
  }
})();