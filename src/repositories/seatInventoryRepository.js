// SQL for the authoritative seat inventory (show_seats) of a show.
//
//  - READ MODEL   : listSeatMap / findShowSummary. Used by the seat-selection page, the
//                   box office and (later) the recommendation engine.
//  - LOCKING      : lockShowSeats / lockSeatsById. ALWAYS ordered by id.
//  - TRANSITIONS  : markHeld / freeSeatsOfHold.
//
// DEADLOCK RULE: a deadlock needs two transactions locking the same rows in DIFFERENT
// orders. Every function here that locks several rows does so with ORDER BY id, and the
// services sort ids the same way, so no such pair of transactions can exist.

const db = require('../config/database');

const run = (executor) => executor || db;

// The DATABASE's current time. clock_timestamp() is the real wall clock at the moment of
// the call. (NOW() is frozen at the start of the transaction, which is stale for a
// transaction that spent time waiting for a lock.)
async function databaseNow(executor) {
  const result = await run(executor).query('SELECT clock_timestamp() AS now');
  return result.rows[0].now;
}

// A transaction-scoped advisory lock: "only one hold request per user per show at a time".
// It's released automatically at COMMIT/ROLLBACK. Two parallel requests from the same
// user (a double click) therefore run one after the other instead of racing.
async function lockUserShow(userId, showId, channel, executor) {
  await run(executor).query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
    `hold:${channel}:${userId}:${showId}`,
  ]);
}

// Can this show be sold right now? (Checked before any seat is locked.)
async function findShowForSale(showId, closesMinutesBeforeStart, executor) {
  const result = await run(executor).query(
    `SELECT sh.id, sh.status,
            (t.approval_status = 'APPROVED' AND t.is_active AND sc.is_active) AS visible,
            (sh.start_time - make_interval(mins => $2::int) > clock_timestamp()) AS sales_open
     FROM shows sh
     JOIN screens sc ON sc.id = sh.screen_id
     JOIN theatres t ON t.id = sc.theatre_id
     WHERE sh.id = $1`,
    [showId, closesMinutesBeforeStart]
  );

  const row = result.rows[0];
  if (!row) return null;
  return { id: row.id, status: row.status, visible: row.visible, salesOpen: row.sales_open };
}

async function findShowSummary(showId) {
  const result = await db.query(
    `SELECT sh.id, sh.status, sh.start_time, sh.end_time,
            m.id AS movie_id, m.title AS movie_title, m.certification,
            l.name AS language,
            sc.name AS screen_name, sc.format,
            t.id AS theatre_id, t.name AS theatre_name,
            c.name AS city,
            (t.approval_status = 'APPROVED' AND t.is_active AND sc.is_active) AS visible
     FROM shows sh
     JOIN movies m    ON m.id = sh.movie_id
     JOIN languages l ON l.id = sh.language_id
     JOIN screens sc  ON sc.id = sh.screen_id
     JOIN theatres t  ON t.id = sc.theatre_id
     JOIN cities c    ON c.id = t.city_id
     WHERE sh.id = $1`,
    [showId]
  );

  const row = result.rows[0];
  if (!row) return null;

  return {
    id: row.id,
    status: row.status,
    visible: row.visible,
    startTime: row.start_time,
    endTime: row.end_time,
    movie: { id: row.movie_id, title: row.movie_title, certification: row.certification },
    language: row.language,
    screen: { name: row.screen_name, format: row.format },
    theatre: { id: row.theatre_id, name: row.theatre_name, city: row.city },
  };
}

// THE SEAT-MAP READ MODEL. One row per seat with its EFFECTIVE status:
//   an expired hold counts as AVAILABLE, even if the sweeper hasn't cleaned it yet.
// `heldByViewer` tells the page which held seats are the viewer's own selection.
async function listSeatMap(showId, viewerUserId) {
  const result = await db.query(
    `SELECT ss.id AS show_seat_id, st.id AS seat_id,
            st.row_label, st.seat_number, st.grid_column, st.is_accessible,
            c.name AS category, ss.price_paise,
            CASE WHEN ss.status = 'HELD' AND ss.locked_until <= clock_timestamp()
                 THEN 'AVAILABLE' ELSE ss.status::text END AS status,
            COALESCE(
              ss.status = 'HELD' AND ss.locked_until > clock_timestamp() AND h.user_id = $2::bigint,
              FALSE
            ) AS held_by_viewer
     FROM show_seats ss
     JOIN seats st           ON st.id = ss.seat_id
     JOIN seat_categories c  ON c.id = st.category_id
     LEFT JOIN seat_holds h  ON h.id = ss.hold_id
     WHERE ss.show_id = $1
     ORDER BY st.row_label, st.grid_column`,
    [showId, viewerUserId]
  );

  return result.rows.map((row) => ({
    showSeatId: row.show_seat_id,
    seatId: row.seat_id,
    rowLabel: row.row_label,
    seatNumber: row.seat_number,
    gridColumn: row.grid_column,
    category: row.category,
    pricePaise: row.price_paise,
    isAccessible: row.is_accessible,
    status: row.status,
    heldByViewer: row.held_by_viewer,
  }));
}

function toLockedSeat(row) {
  return {
    id: row.id,
    status: row.status,
    holdId: row.hold_id,
    lockedUntil: row.locked_until,
    pricePaise: row.price_paise,
    rowLabel: row.row_label,
    seatNumber: row.seat_number,
  };
}

// Locks the given seats of ONE show for the rest of the transaction, in ascending id order.
// A second transaction asking for any of the same rows WAITS here until we commit, then
// sees our result. (ORDER BY is applied before the row locks are taken, so the locks are
// acquired in sorted order.)
async function lockShowSeats(showId, ids, executor) {
  const result = await run(executor).query(
    `SELECT ss.id, ss.status, ss.hold_id, ss.locked_until, ss.price_paise,
            st.row_label, st.seat_number
     FROM show_seats ss
     JOIN seats st ON st.id = ss.seat_id
     WHERE ss.show_id = $1 AND ss.id = ANY($2::bigint[])
     ORDER BY ss.id
     FOR UPDATE OF ss`,
    [showId, ids]
  );
  return result.rows.map(toLockedSeat);
}

// Same, when we only know seat-row ids (used when releasing a hold).
async function lockSeatsById(ids, executor) {
  await run(executor).query(
    `SELECT id FROM show_seats WHERE id = ANY($1::bigint[]) ORDER BY id FOR UPDATE`,
    [ids]
  );
}

// Callers must already hold the row locks. The table's state CHECK constraint guarantees
// a HELD seat always has a hold id and an expiry time.
async function markHeld(ids, holdId, expiresAt, executor) {
  await run(executor).query(
    `UPDATE show_seats
     SET status = 'HELD', hold_id = $2, locked_until = $3
     WHERE id = ANY($1::bigint[])`,
    [ids, holdId, expiresAt]
  );
}

// Puts a hold's seats back on sale, except the ones listed in exceptIds.
// The hold_id predicate matters: a seat whose expired hold was already reclaimed by someone
// else now carries THEIR hold id and is left alone. Returns the freed seat ids.
async function freeSeatsOfHold(holdId, exceptIds, executor) {
  const result = await run(executor).query(
    `UPDATE show_seats
     SET status = 'AVAILABLE', hold_id = NULL, locked_until = NULL
     WHERE hold_id = $1 AND status = 'HELD' AND id <> ALL($2::bigint[])
     RETURNING id`,
    [holdId, exceptIds]
  );
  return result.rows.map((row) => row.id);
}

module.exports = {
  databaseNow,
  lockUserShow,
  findShowForSale,
  findShowSummary,
  listSeatMap,
  lockShowSeats,
  lockSeatsById,
  markHeld,
  freeSeatsOfHold,
};