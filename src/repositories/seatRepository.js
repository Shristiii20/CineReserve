// SQL for physical seats, plus the seat-related changes to per-show inventory (show_seats).

const db = require('../config/database');

const run = (executor) => executor || db;

async function findCategories(executor) {
  const result = await run(executor).query(
    'SELECT id, name, base_price_paise FROM seat_categories ORDER BY base_price_paise'
  );
  return result.rows.map((row) => ({ id: row.id, name: row.name, basePricePaise: row.base_price_paise }));
}

// Inserts the whole grid with ONE query (unnest turns the arrays into rows).
// categoryIds is a Map of lower-cased category name -> id.
async function insertMany(screenId, seats, categoryIds, executor) {
  await run(executor).query(
    `INSERT INTO seats (screen_id, row_label, seat_number, grid_column, category_id, is_accessible)
     SELECT $1::bigint, t.*
     FROM unnest($2::text[], $3::int[], $4::int[], $5::int[], $6::bool[]) AS t`,
    [
      screenId,
      seats.map((seat) => seat.rowLabel),
      seats.map((seat) => seat.seatNumber),
      seats.map((seat) => seat.gridColumn),
      seats.map((seat) => categoryIds.get(seat.categoryName.toLowerCase())),
      seats.map((seat) => seat.isAccessible),
    ]
  );
}

async function deleteAllForScreen(screenId, executor) {
  await run(executor).query('DELETE FROM seats WHERE screen_id = $1', [screenId]);
}

async function listByScreen(screenId, executor) {
  const result = await run(executor).query(
    `SELECT st.id, st.row_label, st.seat_number, st.grid_column, st.is_accessible, st.is_active,
            c.name AS category
     FROM seats st
     JOIN seat_categories c ON c.id = st.category_id
     WHERE st.screen_id = $1
     ORDER BY st.row_label, st.grid_column`,
    [screenId]
  );

  return result.rows.map((row) => ({
    id: row.id,
    rowLabel: row.row_label,
    seatNumber: row.seat_number,
    gridColumn: row.grid_column,
    category: row.category,
    isActive: row.is_active,
    isAccessible: row.is_accessible,
  }));
}

// Only seats that really belong to this screen come back. Ids from other screens are
// silently absent, so the caller can detect them by comparing counts.
async function findByIdsInScreen(screenId, ids, executor) {
  const result = await run(executor).query(
    `SELECT id, row_label, seat_number, is_active, is_accessible
     FROM seats
     WHERE screen_id = $1 AND id = ANY($2::bigint[])`,
    [screenId, ids]
  );
  return result.rows.map((row) => ({
    id: row.id,
    label: `${row.row_label}${row.seat_number}`,
    isActive: row.is_active,
    isAccessible: row.is_accessible,
  }));
}

// updates = [{ id, isActive: true|false|null, isAccessible: true|false|null }]
// A null means "leave this flag as it is" (COALESCE keeps the old value).
async function setFlags(updates, executor) {
  await run(executor).query(
    `UPDATE seats st
     SET is_active     = COALESCE(u.is_active, st.is_active),
         is_accessible = COALESCE(u.is_accessible, st.is_accessible)
     FROM unnest($1::bigint[], $2::bool[], $3::bool[]) AS u(id, is_active, is_accessible)
     WHERE st.id = u.id`,
    [
      updates.map((u) => u.id),
      updates.map((u) => u.isActive),
      updates.map((u) => u.isAccessible),
    ]
  );
}

// Seats that someone is currently holding or has booked in an UPCOMING show.
// Disabling those would break a customer's reservation.
async function findLabelsWithActiveReservations(seatIds, executor) {
  const result = await run(executor).query(
    `SELECT DISTINCT st.row_label, st.seat_number
     FROM show_seats ss
     JOIN shows sh ON sh.id = ss.show_id
     JOIN seats st ON st.id = ss.seat_id
     WHERE ss.seat_id = ANY($1::bigint[])
       AND ss.status IN ('HELD', 'BOOKED')
       AND sh.status = 'SCHEDULED'
       AND sh.start_time > NOW()
     ORDER BY st.row_label, st.seat_number`,
    [seatIds]
  );
  return result.rows.map((row) => `${row.row_label}${row.seat_number}`);
}

// A disabled seat must stop being sellable in upcoming shows.
async function blockUpcomingShowSeats(seatIds, executor) {
  const result = await run(executor).query(
    `UPDATE show_seats ss
     SET status = 'BLOCKED'
     FROM shows sh
     WHERE sh.id = ss.show_id
       AND ss.seat_id = ANY($1::bigint[])
       AND ss.status = 'AVAILABLE'
       AND sh.status = 'SCHEDULED'
       AND sh.start_time > NOW()`,
    [seatIds]
  );
  return result.rowCount;
}

// ...and a repaired seat becomes sellable again.
async function unblockUpcomingShowSeats(seatIds, executor) {
  const result = await run(executor).query(
    `UPDATE show_seats ss
     SET status = 'AVAILABLE'
     FROM shows sh
     WHERE sh.id = ss.show_id
       AND ss.seat_id = ANY($1::bigint[])
       AND ss.status = 'BLOCKED'
       AND sh.status = 'SCHEDULED'
       AND sh.start_time > NOW()`,
    [seatIds]
  );
  return result.rowCount;
}

module.exports = {
  findCategories,
  insertMany,
  deleteAllForScreen,
  listByScreen,
  findByIdsInScreen,
  setFlags,
  findLabelsWithActiveReservations,
  blockUpcomingShowSeats,
  unblockUpcomingShowSeats,
};