// SQL for the seat_holds table (the temporary reservations).

const db = require('../config/database');

const run = (executor) => executor || db;

async function insertHold({ userId, showId, channel, expiresAt }, executor) {
  const result = await run(executor).query(
    `INSERT INTO seat_holds (user_id, show_id, channel, expires_at)
     VALUES ($1, $2, $3, $4)
     RETURNING id`,
    [userId, showId, channel, expiresAt]
  );
  return result.rows[0].id;
}

// The user's current ACTIVE online hold on a show, if any. (A hold whose time has run out
// but which the sweeper hasn't cleaned up yet is still ACTIVE here, which is exactly what we
// want: the new hold replaces it.)
async function findActiveHold({ userId, showId, channel }, executor) {
  const result = await run(executor).query(
    `SELECT id FROM seat_holds
     WHERE user_id = $1 AND show_id = $2 AND channel = $3 AND status = 'ACTIVE'`,
    [userId, showId, channel]
  );
  return result.rows[0] ? { id: result.rows[0].id } : null;
}

async function listHoldSeatIds(holdId, executor) {
  const result = await run(executor).query(
    `SELECT id FROM show_seats WHERE hold_id = $1 AND status = 'HELD'`,
    [holdId]
  );
  return result.rows.map((row) => row.id);
}

async function findById(holdId, { lock = false, executor } = {}) {
  const result = await run(executor).query(
    `SELECT id, user_id, show_id, channel, status, expires_at
     FROM seat_holds
     WHERE id = $1
     ${lock ? 'FOR UPDATE' : ''}`,
    [holdId]
  );

  const row = result.rows[0];
  if (!row) return null;
  return {
    id: row.id,
    userId: row.user_id,
    showId: row.show_id,
    channel: row.channel,
    status: row.status,
    expiresAt: row.expires_at,
  };
}

// Only moves a hold that is still ACTIVE, so a finished hold can never be "un-finished"
// or overwritten by a late, racing request.
async function setStatusIfActive(holdId, status, executor) {
  const result = await run(executor).query(
    `UPDATE seat_holds SET status = $2 WHERE id = $1 AND status = 'ACTIVE'`,
    [holdId, status]
  );
  return result.rowCount > 0;
}

// Holds whose time has run out and that are still marked ACTIVE (served by the partial
// index idx_seat_holds_expiry).
async function findDueHolds(limit) {
  const result = await db.query(
    `SELECT id FROM seat_holds
     WHERE status = 'ACTIVE' AND expires_at <= clock_timestamp()
     ORDER BY expires_at
     LIMIT $1`,
    [limit]
  );
  return result.rows.map((row) => row.id);
}

// The hold as the API shows it: status, countdown and the seats it currently covers.
async function getHoldDetails(holdId) {
  const holdResult = await db.query(
    `SELECT id, user_id, show_id, channel, status, expires_at,
            (expires_at <= clock_timestamp()) AS expired,
            GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (expires_at - clock_timestamp()))))::int AS remaining_seconds
     FROM seat_holds
     WHERE id = $1`,
    [holdId]
  );

  const hold = holdResult.rows[0];
  if (!hold) return null;

  // A hold nobody has swept yet but whose time is up is EXPIRED as far as clients care.
  const status = hold.status === 'ACTIVE' && hold.expired ? 'EXPIRED' : hold.status;
  const live = status === 'ACTIVE';

  let seats = [];
  if (live) {
    const seatResult = await db.query(
      `SELECT ss.id AS show_seat_id, ss.price_paise, st.row_label, st.seat_number, c.name AS category
       FROM show_seats ss
       JOIN seats st          ON st.id = ss.seat_id
       JOIN seat_categories c ON c.id = st.category_id
       WHERE ss.hold_id = $1
       ORDER BY st.row_label, st.grid_column`,
      [holdId]
    );
    seats = seatResult.rows.map((row) => ({
      showSeatId: row.show_seat_id,
      label: `${row.row_label}${row.seat_number}`,
      category: row.category,
      pricePaise: row.price_paise,
    }));
  }

  return {
    id: hold.id,
    userId: hold.user_id,
    showId: hold.show_id,
    channel: hold.channel,
    status,
    expiresAt: hold.expires_at,
    remainingSeconds: live ? hold.remaining_seconds : 0,
    seats,
    totalPaise: seats.reduce((sum, seat) => sum + seat.pricePaise, 0),
  };
}

module.exports = {
  insertHold,
  findActiveHold,
  listHoldSeatIds,
  findById,
  setStatusIfActive,
  findDueHolds,
  getHoldDetails,
};