// Proves the reservation engine is correct under concurrency.
//
//   node tests/concurrency/hold-race.js          (100 competing users)
//   node tests/concurrency/hold-race.js 500      (500 competing users)
//
// It calls reservationService.holdSeats() directly (the same function the HTTP route
// calls), with many different users at once. It creates throw-away users
// racer-N@cinereserve.test, uses 6 free seats of an upcoming show, and cleans up after itself.

// A bigger connection pool lets more transactions truly overlap.
process.env.DB_POOL_MAX = process.env.DB_POOL_MAX || '40';

const db = require('../../src/config/database');
const reservationService = require('../../src/services/reservationService');

const RACERS = Number(process.argv[2]) || 100;
let allPassed = true;

function check(label, condition, detail = '') {
  console.log(`  ${condition ? '✅' : '❌'} ${label}${detail ? ' ' + detail : ''}`);
  if (!condition) allPassed = false;
}

function shuffle(list) {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const isUnavailable = (result) => result.status === 'rejected' && result.reason.errorCode === 'SEATS_UNAVAILABLE';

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

// Frees every seat held by the test users and removes their holds.
async function releaseRacerHolds(racerIds) {
  await db.query(
    `UPDATE show_seats
     SET status = 'AVAILABLE', hold_id = NULL, locked_until = NULL
     WHERE hold_id IN (SELECT id FROM seat_holds WHERE user_id = ANY($1::bigint[]))`,
    [racerIds]
  );
  await db.query('DELETE FROM seat_holds WHERE user_id = ANY($1::bigint[])', [racerIds]);
}

async function pickShowAndSeats() {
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
  if (show.rowCount === 0) {
    throw new Error('No upcoming show found. Run "npm run seed" first.');
  }

  const showId = show.rows[0].id;
  const seats = await db.query(
    `SELECT id FROM show_seats WHERE show_id = $1 AND status = 'AVAILABLE' ORDER BY id LIMIT 6`,
    [showId]
  );
  if (seats.rowCount < 6) {
    throw new Error('The chosen show has fewer than 6 free seats.');
  }

  return { showId, seatIds: seats.rows.map((row) => row.id) };
}

// ---------------------------------------------------------------------
// Scenario 1: everybody wants the SAME seat
// ---------------------------------------------------------------------
async function sameSeatRace(showId, seatId, racerIds) {
  console.log(`\n1) ${racerIds.length} users try to hold the SAME seat at the same instant`);

  const results = await Promise.allSettled(
    racerIds.map((userId) => reservationService.holdSeats({ showId, showSeatIds: [seatId], userId }))
  );

  const winners = results.filter((result) => result.status === 'fulfilled');
  const turnedAway = results.filter(isUnavailable);
  const broken = results.filter((result) => result.status === 'rejected' && !isUnavailable(result));

  check('exactly one winner', winners.length === 1, `(${winners.length})`);
  check('everyone else was told "seat unavailable"', turnedAway.length === racerIds.length - 1, `(${turnedAway.length})`);
  check('no unexpected errors', broken.length === 0, broken[0] ? `(${broken[0].reason.message})` : '');

  const active = await db.query(
    `SELECT COUNT(*) AS total FROM seat_holds WHERE user_id = ANY($1::bigint[]) AND status = 'ACTIVE'`,
    [racerIds]
  );
  check('exactly ONE active hold exists (the losers left no trace)', Number(active.rows[0].total) === 1);

  const seat = await db.query('SELECT status, hold_id FROM show_seats WHERE id = $1', [seatId]);
  check(
    'the seat is HELD by the winner',
    winners.length === 1 && seat.rows[0].status === 'HELD' && seat.rows[0].hold_id === winners[0].value.id
  );
}

// ---------------------------------------------------------------------
// Scenario 2: overlapping GROUPS, requested in random order (the deadlock trap)
// ---------------------------------------------------------------------
async function overlappingGroupsRace(showId, seatIds, racerIds) {
  console.log(`\n2) ${racerIds.length} users request overlapping groups of 2 to 4 seats, in random order`);

  const results = await Promise.allSettled(
    racerIds.map((userId) => {
      const size = 2 + Math.floor(Math.random() * 3);
      const group = shuffle(seatIds).slice(0, size); // random ORDER is what causes deadlocks in naive code
      return reservationService.holdSeats({ showId, showSeatIds: group, userId });
    })
  );

  const holds = results.filter((result) => result.status === 'fulfilled').map((result) => result.value);
  const broken = results.filter((result) => result.status === 'rejected' && !isUnavailable(result));

  check(
    'no deadlocks or other errors',
    broken.length === 0,
    broken[0] ? `(${broken[0].reason.code || ''} ${broken[0].reason.message})` : ''
  );

  const claimed = holds.flatMap((hold) => hold.seats.map((seat) => seat.showSeatId));
  check('no seat was given to two different holds', new Set(claimed).size === claimed.length);

  const rows = await db.query(
    `SELECT hold_id, COUNT(*) AS seats
     FROM show_seats WHERE id = ANY($1::bigint[]) AND status = 'HELD'
     GROUP BY hold_id`,
    [seatIds]
  );
  const seatsByHold = new Map(rows.rows.map((row) => [row.hold_id, Number(row.seats)]));
  check(
    'every successful hold owns ALL of its seats (no partial reservations)',
    holds.every((hold) => seatsByHold.get(hold.id) === hold.seats.length)
  );

  console.log(`     ${holds.length} users got seats, ${results.length - holds.length} were turned away`);
}

// ---------------------------------------------------------------------
// Scenario 3: ONE user double/triple clicks
// ---------------------------------------------------------------------
async function repeatedClicks(showId, seatIds, userId) {
  console.log('\n3) ONE user sends the same hold request 10 times in parallel');

  const group = seatIds.slice(0, 2);
  const results = await Promise.allSettled(
    Array.from({ length: 10 }, () => reservationService.holdSeats({ showId, showSeatIds: group, userId }))
  );
  check('all requests succeed (each one replaces the previous)', results.every((result) => result.status === 'fulfilled'));

  const counts = await db.query(
    `SELECT status, COUNT(*) AS total FROM seat_holds WHERE user_id = $1 AND show_id = $2 GROUP BY status`,
    [userId, showId]
  );
  const byStatus = Object.fromEntries(counts.rows.map((row) => [row.status, Number(row.total)]));
  check('exactly one ACTIVE hold remains', byStatus.ACTIVE === 1, `(${byStatus.ACTIVE || 0})`);
  check('the other nine were RELEASED', byStatus.RELEASED === 9, `(${byStatus.RELEASED || 0})`);
}

// ---------------------------------------------------------------------
// Scenario 4: an expired hold is reclaimed, then cleaned up
// ---------------------------------------------------------------------
async function expiryAndReclaim(showId, seatId, userA, userB) {
  console.log('\n4) An expired hold is reclaimed by the next buyer, then tidied up by the sweeper');

  const holdA = await reservationService.holdSeats({ showId, showSeatIds: [seatId], userId: userA, ttlSecondsOverride: 1 });
  await wait(1500); // let it expire; the sweeper has NOT run

  const holdB = await reservationService.holdSeats({ showId, showSeatIds: [seatId], userId: userB });
  check('the next buyer got the seat without waiting for any sweeper', holdB.status === 'ACTIVE');

  const seat = await db.query('SELECT hold_id FROM show_seats WHERE id = $1', [seatId]);
  check('the seat now belongs to the new hold', seat.rows[0].hold_id === holdB.id);

  const expired = await reservationService.expireDueHolds(100);
  check('the sweeper expired the stale hold', expired >= 1, `(${expired})`);

  const states = await db.query('SELECT id, status FROM seat_holds WHERE id = ANY($1::uuid[])', [[holdA.id, holdB.id]]);
  const statusOf = Object.fromEntries(states.rows.map((row) => [row.id, row.status]));
  check('first hold is EXPIRED, second is still ACTIVE', statusOf[holdA.id] === 'EXPIRED' && statusOf[holdB.id] === 'ACTIVE');

  const after = await db.query('SELECT status, hold_id FROM show_seats WHERE id = $1', [seatId]);
  check(
    "the sweeper did NOT free the seat (it belongs to the second hold)",
    after.rows[0].status === 'HELD' && after.rows[0].hold_id === holdB.id
  );
}

async function main() {
  const startedAt = (await db.query(`SELECT clock_timestamp() - INTERVAL '1 second' AS at`)).rows[0].at;
  const racerIds = await createRacers(RACERS);
  await releaseRacerHolds(racerIds);

  const { showId, seatIds } = await pickShowAndSeats();
  console.log(`Show ${showId}, testing with seats ${seatIds.join(', ')}; ${RACERS} racing users`);

  try {
    await sameSeatRace(showId, seatIds[0], racerIds);
    await releaseRacerHolds(racerIds);

    await overlappingGroupsRace(showId, seatIds, racerIds);
    await releaseRacerHolds(racerIds);

    await repeatedClicks(showId, seatIds, racerIds[0]);
    await releaseRacerHolds(racerIds);

    await expiryAndReclaim(showId, seatIds[0], racerIds[0], racerIds[1]);
  } finally {
    await releaseRacerHolds(racerIds);
    await db.query(
      `DELETE FROM outbox_events WHERE aggregate_type = 'show' AND aggregate_id = $1 AND created_at >= $2`,
      [String(showId), startedAt]
    );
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