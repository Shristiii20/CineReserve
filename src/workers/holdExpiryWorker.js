// Background job: every few seconds, mark holds whose time ran out as EXPIRED and put their
// seats back on sale.
//
// It is only HOUSEKEEPING. Correctness doesn't depend on it, because a seat with an expired
// hold is already treated as available (seat map) and is reclaimed on the spot by the next
// buyer (holdSeats). In V2 this becomes a BullMQ job; the function it calls stays the same.

const config = require('../config/environment');
const reservationService = require('../services/reservationService');

const BATCH_SIZE = 100;

let timer = null;
let currentSweep = null;

async function sweepOnce() {
  let total = 0;

  // Keep going while full batches come back, so a big backlog is cleared in one pass.
  for (;;) {
    const expired = await reservationService.expireDueHolds(BATCH_SIZE);
    total += expired;
    if (expired < BATCH_SIZE) break;
  }

  if (total > 0) {
    console.log(`🧹 Released ${total} expired seat hold${total === 1 ? '' : 's'}`);
  }
}

function sweep() {
  if (currentSweep) return; // never run two sweeps at once in this process

  currentSweep = sweepOnce()
    .catch((err) => console.error('Hold sweeper failed:', err.message))
    .finally(() => {
      currentSweep = null;
    });
}

function start() {
  const seconds = config.holds.sweepIntervalSeconds;
  if (timer || seconds <= 0) return;

  timer = setInterval(sweep, seconds * 1000);
  timer.unref(); // don't keep the process alive just for this timer
  console.log(`🧹 Hold sweeper running every ${seconds}s`);
}

// Stops the timer and waits for a sweep that is already running, so shutdown never closes
// the database pool underneath it.
async function stop() {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
  if (currentSweep) {
    await currentSweep;
  }
}

module.exports = { start, stop };