// SQL for bookings, their seats (booking_items) and their payments.
// Functions that can run inside a transaction take an optional `executor`.

const db = require('../config/database');

const run = (executor) => executor || db;

const BOOKING_COLUMNS =
  'id, reference, user_id, show_id, hold_id, status, total_amount_paise, channel, confirmed_at, created_at';

function toBooking(row) {
  return {
    id: row.id,
    reference: row.reference,
    userId: row.user_id,
    showId: row.show_id,
    holdId: row.hold_id,
    status: row.status,
    totalAmountPaise: row.total_amount_paise,
    channel: row.channel,
    confirmedAt: row.confirmed_at,
    createdAt: row.created_at,
  };
}

// Returns the new id, or null if that reference was already taken (the caller tries another).
// ON CONFLICT DO NOTHING makes a clash a quiet "no row" instead of an error that would
// abort the whole transaction.
async function insert({ reference, userId, showId, holdId, totalAmountPaise, channel }, executor) {
  const result = await run(executor).query(
    `INSERT INTO bookings (reference, user_id, show_id, hold_id, status, total_amount_paise, channel)
     VALUES ($1, $2, $3, $4, 'PAYMENT_PENDING', $5, $6)
     ON CONFLICT (reference) DO NOTHING
     RETURNING id`,
    [reference, userId, showId, holdId, totalAmountPaise, channel]
  );
  return result.rows[0] ? result.rows[0].id : null;
}

// seats = [{ id, pricePaise }]. The price is the one frozen on the held seat.
async function insertItems(bookingId, seats, executor) {
  await run(executor).query(
    `INSERT INTO booking_items (booking_id, show_seat_id, price_paise)
     SELECT $1::bigint, t.*
     FROM unnest($2::bigint[], $3::int[]) AS t`,
    [bookingId, seats.map((seat) => seat.id), seats.map((seat) => seat.pricePaise)]
  );
}

async function findByHold(holdId, executor) {
  const result = await run(executor).query(`SELECT ${BOOKING_COLUMNS} FROM bookings WHERE hold_id = $1`, [holdId]);
  return result.rows[0] ? toBooking(result.rows[0]) : null;
}

async function findById(id, { lock = false, executor } = {}) {
  const result = await run(executor).query(
    `SELECT ${BOOKING_COLUMNS} FROM bookings WHERE id = $1 ${lock ? 'FOR UPDATE' : ''}`,
    [id]
  );
  return result.rows[0] ? toBooking(result.rows[0]) : null;
}

async function listItemSeatIds(bookingId, executor) {
  const result = await run(executor).query('SELECT show_seat_id FROM booking_items WHERE booking_id = $1', [bookingId]);
  return result.rows.map((row) => row.show_seat_id);
}

// A booking on this hold that is still waiting for payment.
async function findPendingByHold(holdId, executor) {
  const result = await run(executor).query(
    `SELECT id, reference FROM bookings WHERE hold_id = $1 AND status IN ('PENDING', 'PAYMENT_PENDING')`,
    [holdId]
  );
  return result.rows[0] ? { id: result.rows[0].id, reference: result.rows[0].reference } : null;
}

// When a hold ends, a booking still waiting for payment ends with it.
async function markEndedByHold(holdId, status, executor) {
  await run(executor).query(
    `UPDATE bookings SET status = $2 WHERE hold_id = $1 AND status IN ('PENDING', 'PAYMENT_PENDING')`,
    [holdId, status]
  );
}

// HELD -> BOOKED. Callers must hold the row locks. A BOOKED seat keeps its hold id (the
// booking points at it) but has no expiry; the table's CHECK constraint enforces that shape.
async function markSeatsBooked(seatIds, holdId, executor) {
  const result = await run(executor).query(
    `UPDATE show_seats
     SET status = 'BOOKED', locked_until = NULL
     WHERE id = ANY($1::bigint[]) AND hold_id = $2 AND status = 'HELD'`,
    [seatIds, holdId]
  );
  return result.rowCount;
}

async function setConfirmed(bookingId, executor) {
  await run(executor).query(
    `UPDATE bookings SET status = 'CONFIRMED', confirmed_at = NOW() WHERE id = $1`,
    [bookingId]
  );
}

async function insertPayment({ bookingId, gateway, orderId, paymentId, amountPaise }, executor) {
  await run(executor).query(
    `INSERT INTO payments (booking_id, gateway, gateway_order_id, gateway_payment_id, amount_paise, status, paid_at)
     VALUES ($1, $2, $3, $4, $5, 'PAID', NOW())`,
    [bookingId, gateway, orderId, paymentId, amountPaise]
  );
}

// ----------------------------------------------------------------------
// Booking as shown to the customer
// ----------------------------------------------------------------------

const DETAILS_SELECT = `
  SELECT b.id, b.reference, b.user_id, b.hold_id, b.status, b.total_amount_paise, b.channel,
         b.confirmed_at, b.created_at,
         sh.id AS show_id, sh.start_time, sh.end_time,
         m.id AS movie_id, m.title AS movie_title, m.certification,
         l.name AS language,
         sc.name AS screen_name, sc.format,
         t.id AS theatre_id, t.name AS theatre_name, t.address, c.name AS city,
         (h.expires_at <= clock_timestamp()) AS hold_expired,
         GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (h.expires_at - clock_timestamp()))))::int AS remaining_seconds
  FROM bookings b
  JOIN seat_holds h ON h.id = b.hold_id
  JOIN shows sh     ON sh.id = b.show_id
  JOIN movies m     ON m.id = sh.movie_id
  JOIN languages l  ON l.id = sh.language_id
  JOIN screens sc   ON sc.id = sh.screen_id
  JOIN theatres t   ON t.id = sc.theatre_id
  JOIN cities c     ON c.id = t.city_id`;

// whereClause uses $1 for the single value passed in.
async function findDetails(whereClause, value) {
  const result = await db.query(`${DETAILS_SELECT} WHERE ${whereClause}`, [value]);
  const row = result.rows[0];
  if (!row) return null;

  const [items, payment] = await Promise.all([
    db.query(
      `SELECT bi.price_paise, st.row_label, st.seat_number, c.name AS category
       FROM booking_items bi
       JOIN show_seats ss     ON ss.id = bi.show_seat_id
       JOIN seats st          ON st.id = ss.seat_id
       JOIN seat_categories c ON c.id = st.category_id
       WHERE bi.booking_id = $1
       ORDER BY st.row_label, st.grid_column`,
      [row.id]
    ),
    db.query(
      `SELECT gateway, status, amount_paise, paid_at
       FROM payments
       WHERE booking_id = $1 AND status <> 'FAILED'
       ORDER BY id DESC LIMIT 1`,
      [row.id]
    ),
  ]);

  // A booking nobody paid for whose hold ran out is EXPIRED as far as the customer cares,
  // even if the sweeper hasn't recorded it yet.
  const status = row.status === 'PAYMENT_PENDING' && row.hold_expired ? 'EXPIRED' : row.status;

  return {
    id: row.id,
    reference: row.reference,
    userId: row.user_id,
    holdId: row.hold_id,
    channel: row.channel,
    status,
    totalPaise: row.total_amount_paise,
    createdAt: row.created_at,
    confirmedAt: row.confirmed_at,
    remainingSeconds: status === 'PAYMENT_PENDING' ? row.remaining_seconds : 0,
    show: {
      id: row.show_id,
      startTime: row.start_time,
      endTime: row.end_time,
      movie: { id: row.movie_id, title: row.movie_title, certification: row.certification },
      language: row.language,
      screen: { name: row.screen_name, format: row.format },
      theatre: { id: row.theatre_id, name: row.theatre_name, address: row.address, city: row.city },
    },
    seats: items.rows.map((item) => ({
      label: `${item.row_label}${item.seat_number}`,
      category: item.category,
      pricePaise: item.price_paise,
    })),
    payment: payment.rows[0]
      ? {
          gateway: payment.rows[0].gateway,
          status: payment.rows[0].status,
          amountPaise: payment.rows[0].amount_paise,
          paidAt: payment.rows[0].paid_at,
        }
      : null,
  };
}

const findDetailsByReference = (reference) => findDetails('b.reference = $1', reference);
const findDetailsById = (id) => findDetails('b.id = $1', id);

// Newest shows first (idx_user_bookings serves the lookup by user).
async function listForUser(userId) {
  const result = await db.query(
    `SELECT b.reference, b.status, b.total_amount_paise, b.created_at,
            sh.start_time,
            m.title AS movie_title, t.name AS theatre_name, sc.name AS screen_name,
            (SELECT COUNT(*) FROM booking_items bi WHERE bi.booking_id = b.id) AS seat_count,
            (h.expires_at <= clock_timestamp()) AS hold_expired
     FROM bookings b
     JOIN seat_holds h ON h.id = b.hold_id
     JOIN shows sh     ON sh.id = b.show_id
     JOIN movies m     ON m.id = sh.movie_id
     JOIN screens sc   ON sc.id = sh.screen_id
     JOIN theatres t   ON t.id = sc.theatre_id
     WHERE b.user_id = $1
     ORDER BY sh.start_time DESC
     LIMIT 100`,
    [userId]
  );

  return result.rows.map((row) => ({
    reference: row.reference,
    status: row.status === 'PAYMENT_PENDING' && row.hold_expired ? 'EXPIRED' : row.status,
    totalPaise: row.total_amount_paise,
    seatCount: Number(row.seat_count),
    startTime: row.start_time,
    createdAt: row.created_at,
    movieTitle: row.movie_title,
    theatreName: row.theatre_name,
    screenName: row.screen_name,
  }));
}

module.exports = {
  insert,
  insertItems,
  findByHold,
  findById,
  listItemSeatIds,
  findPendingByHold,
  markEndedByHold,
  markSeatsBooked,
  setConfirmed,
  insertPayment,
  findDetailsByReference,
  findDetailsById,
  listForUser,
};