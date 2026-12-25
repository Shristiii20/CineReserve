// Proves the booking flow stays consistent under duplicate and racing requests.
//
//   node tests/concurrency/booking-race.js        (20 simultaneous expiry-vs-payment races)
//   node tests/concurrency/booking-race.js 40
//
// Calls the same service functions the HTTP routes call. Creates throw-away users
// racer-N@cinereserve.test and cleans everything up afterwards.

process.env.DB_POOL_MAX = process.env.DB_POOL_MAX || '40';

const db = require('../../src/config/database');
const reservationService = require('../../src/services/reservationService');
const bookingService = require('../../src/services/bookingService');

const RACES = Number(process.argv[2]) || 20;
let allPassed = true;

function check(label, condition, detail = '') {
  console.log(`  ${condition ? '✅' : '❌'} ${label}${detail ? ' ' + detail : ''}`);
  if (!condition) allPassed = false;
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function createRacers(count) {
  const result = await db.query(
    `INSERT INTO users (name, email, password_hash, is_email_verified)
     SELECT 'Racer ' || n, 'racer-' || n || '@cinereserve.test', 'not-a-real-hash', TRUE
     FROM generate_series(1, $1::int) AS n
     ON CONFLICT (email) DO UPDATE SET is_email_verified = TRUE
     RETURNING id`,
    [count]
  );
  return result.rows.map((row) => row.id);
}

// Removes everything the test users created, in an order the foreign keys allow.
async function cleanup(racerIds) {
  const bookings = await db.query('SELECT reference FROM bookings WHERE user_id = ANY($1::bigint[])', [racerIds]);
  const references = bookings.rows.map((row) => row.reference);

  await db.query(
    'DELETE FROM payments WHERE booking_id IN (SELECT id FROM bookings WHERE user_id = ANY($1::bigint[]))',
    [racerIds]
  );
  await db.query('DELETE FROM bookings WHERE user_id = ANY($1::bigint[])', [racerIds]);
  await db.query(
    `UPDATE show_seats
     SET status = 'AVAILABLE', hold_id = NULL, locked_until = NULL
     WHERE hold_id IN (SELECT id FROM seat_holds WHERE user_id = ANY($1::bigint[]))`,
    [racerIds]
  );
  await db.query('DELETE FROM seat_holds WHERE user_id = ANY($1::bigint[])', [racerIds]);
  await db.query('DELETE FROM notifications WHERE user_id = ANY($1::bigint[])', [racerIds]);
  if (references.length > 0) {
    await db.query(`DELETE FROM outbox_events WHERE aggregate_type = 'booking' AND aggregate_id = ANY($1::text[])`, [references]);
  }
}

async function pickShowAndSeats(count) {
  const show = await db.query(
    `SELECT sh.id
     FROM shows sh
     JOIN screens sc ON sc.id = sh.screen_id
     JOIN theatres t ON t.id = sc.theatre_id
     WHERE sh.status = 'SCHEDULED' AND t.approval_status = 'APPROVED' AND t.is_active AND sc.is_active
       AND sh.start_time > NOW() + INTERVAL '1 hour'
     ORDER BY sh.start_time
     LIMIT 1`
  );
  if (show.rowCount === 0) throw new Error('No upcoming show found. Run "npm run seed" first.');

  const showId = show.rows[0].id;
  const seats = await db.query(
    `SELECT id FROM show_seats WHERE show_id = $1 AND status = 'AVAILABLE' ORDER BY id LIMIT $2`,
    [showId, count]
  );
  if (seats.rowCount < count) throw new Error(`The chosen show has fewer than ${count} free seats.`);

  return { showId, seatIds: seats.rows.map((row) => row.id) };
}

// ---------------------------------------------------------------------
// Scenario 1: duplicate requests
// ---------------------------------------------------------------------
async function duplicateRequests(showId, seatId, userId) {
  console.log('\n1) Duplicates: 20 parallel "create booking" calls, then 20 identical payment callbacks');

  const hold = await reservationService.holdSeats({ showId, showSeatIds: [seatId], userId });

  const created = await Promise.allSettled(
    Array.from({ length: 20 }, () => bookingService.createBooking({ holdId: hold.id, userId }))
  );
  check('all 20 create calls succeeded', created.every((result) => result.status === 'fulfilled'));

  const references = new Set(created.filter((r) => r.status === 'fulfilled').map((r) => r.value.booking.reference));
  check('they all returned the SAME booking', references.size === 1);

  const bookingRows = await db.query('SELECT COUNT(*) AS total FROM bookings WHERE hold_id = $1', [hold.id]);
  check('exactly one booking row exists', Number(bookingRows.rows[0].total) === 1);

  const booking = created[0].value.booking;
  const payment = {
    gateway: 'SIMULATED',
    orderId: 'race_order_dup',
    paymentId: 'race_pay_dup',
    amountPaise: booking.totalPaise,
  };

  const confirmed = await Promise.allSettled(
    Array.from({ length: 20 }, () => bookingService.confirmBooking({ bookingId: booking.id, payment }))
  );
  check('all 20 duplicate payment callbacks were handled without error', confirmed.every((r) => r.status === 'fulfilled'));
  check('the booking is CONFIRMED', confirmed.every((r) => r.value.status === 'CONFIRMED'));

  const payments = await db.query(`SELECT COUNT(*) AS total FROM payments WHERE booking_id = $1 AND status = 'PAID'`, [booking.id]);
  check('exactly ONE payment was recorded', Number(payments.rows[0].total) === 1);

  const notes = await db.query(
    `SELECT COUNT(*) AS total FROM notifications WHERE type = 'BOOKING_CONFIRMED' AND data->>'reference' = $1`,
    [booking.reference]
  );
  check('exactly ONE confirmation notification was created', Number(notes.rows[0].total) === 1);

  const events = await db.query(
    `SELECT COUNT(*) AS total FROM outbox_events
     WHERE aggregate_type = 'booking' AND aggregate_id = $1 AND event_type = 'booking.confirmed'`,
    [booking.reference]
  );
  check('exactly ONE booking.confirmed event was queued', Number(events.rows[0].total) === 1);

  const seat = await db.query('SELECT status, locked_until FROM show_seats WHERE id = $1', [seatId]);
  check('the seat is BOOKED', seat.rows[0].status === 'BOOKED' && seat.rows[0].locked_until === null);
}

// ---------------------------------------------------------------------
// Scenario 2: the reservation expires at the very moment the payment arrives
// ---------------------------------------------------------------------
async function expiryVersusPayment(showId, seatIds, racerIds) {
  console.log(`\n2) The hold expires at the SAME moment the payment arrives (${seatIds.length} races in parallel)`);

  const prepared = await Promise.all(
    seatIds.map(async (seatId, index) => {
      const userId = racerIds[index];
      const hold = await reservationService.holdSeats({ showId, showSeatIds: [seatId], userId, ttlSecondsOverride: 3 });
      const { booking } = await bookingService.createBooking({ holdId: hold.id, userId });
      return { hold, booking };
    })
  );

  const results = await Promise.all(
    prepared.map(async ({ hold, booking }, index) => {
      // Fire within +/- 15 ms of the exact expiry moment, so the two paths really collide.
      const fireAt = new Date(hold.expiresAt).getTime() + Math.floor(Math.random() * 31) - 15;
      await wait(Math.max(0, fireAt - Date.now()));

      const payment = {
        gateway: 'SIMULATED',
        orderId: `race_order_${index}`,
        paymentId: `race_pay_${index}`,
        amountPaise: booking.totalPaise,
      };

      const [paid, swept] = await Promise.allSettled([
        bookingService.confirmBooking({ bookingId: booking.id, payment }),
        reservationService.expireDueHolds(100),
      ]);
      return { bookingId: booking.id, paid, swept };
    })
  );

  const unexpected = results.flatMap((result) => [result.paid, result.swept]).filter(
    (outcome) => outcome.status === 'rejected' && outcome.reason.errorCode !== 'HOLD_EXPIRED'
  );
  check('no unexpected errors', unexpected.length === 0, unexpected[0] ? `(${unexpected[0].reason.message})` : '');

  const states = await db.query(
    `SELECT b.status AS booking_status, h.status AS hold_status,
            ss.status AS seat_status, ss.hold_id AS seat_hold_id, h.id AS hold_id,
            (SELECT COUNT(*) FROM payments p WHERE p.booking_id = b.id AND p.status = 'PAID') AS paid_payments
     FROM bookings b
     JOIN seat_holds h     ON h.id = b.hold_id
     JOIN booking_items bi ON bi.booking_id = b.id
     JOIN show_seats ss    ON ss.id = bi.show_seat_id
     WHERE b.id = ANY($1::bigint[])`,
    [results.map((result) => result.bookingId)]
  );

  let confirmed = 0;
  let expired = 0;
  let inconsistent = 0;

  states.rows.forEach((row) => {
    const paidInTime =
      row.booking_status === 'CONFIRMED' && row.hold_status === 'CONFIRMED' &&
      row.seat_status === 'BOOKED' && row.seat_hold_id === row.hold_id && Number(row.paid_payments) === 1;

    const expiredFirst =
      row.booking_status === 'EXPIRED' && row.hold_status === 'EXPIRED' &&
      row.seat_status === 'AVAILABLE' && row.seat_hold_id === null && Number(row.paid_payments) === 0;

    if (paidInTime) confirmed += 1;
    else if (expiredFirst) expired += 1;
    else inconsistent += 1;
  });

  check(
    'EVERY race ended in a consistent state (sold with one payment, OR released with none)',
    inconsistent === 0 && states.rows.length === seatIds.length,
    `(${inconsistent} inconsistent)`
  );
  console.log(`     ${confirmed} paid just in time, ${expired} expired first`);
}

async function main() {
  const racerIds = await createRacers(RACES + 1);
  await cleanup(racerIds);

  const { showId, seatIds } = await pickShowAndSeats(RACES + 1);
  console.log(`Show ${showId}; ${RACES} expiry-vs-payment races plus the duplicate-request scenario`);

  try {
    await duplicateRequests(showId, seatIds[0], racerIds[0]);
    await expiryVersusPayment(showId, seatIds.slice(1), racerIds.slice(1));
  } finally {
    await cleanup(racerIds);
    await db.query('DELETE FROM users WHERE id = ANY($1::bigint[])', [racerIds]);
    await db.closePool();
  }

  console.log(allPassed ? '\n✅ ALL CHECKS PASSED' : '\n❌ SOME CHECKS FAILED');
  process.exit(allPassed ? 0 : 1);
}

main().catch(async (err) => {
  console.error('❌', err.message);
  await db.closePool().catch(() => {});
  process.exit(1);
});