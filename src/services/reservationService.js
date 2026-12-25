// THE RESERVATION ENGINE. Every way of selling a seat goes through here.
//
//   holdSeats(...)        reserve seats for a few minutes (all of them, or none)
//   getHold(...)          look at a hold
//   releaseHold(...)      give the seats back
//   expireDueHolds(...)   background clean-up of holds whose time ran out
//
// WHY IT IS CORRECT UNDER CONCURRENCY (the five rules)
//
//  1. ALL-OR-NOTHING. Everything happens in ONE transaction. If any requested seat is
//     unavailable we throw, the transaction rolls back, and nothing was changed.
//
//  2. ROW LOCKS. We lock the requested seat rows with SELECT ... FOR UPDATE. A second
//     transaction wanting any of those rows waits, then sees our committed result.
//     (Check-then-update without a lock is the classic race condition.)
//
//  3. ONE LOCK ORDER. Every transaction locks seat rows in ascending id order, whatever
//     order the user clicked them in, and always locks  seats -> hold -> booking.
//     Two transactions can therefore never each hold a row the other needs: no deadlocks.
//
//  4. THE DATABASE CLOCK. Expiry is judged with the database's own clock after the locks
//     are held, not with the (possibly skewed or stale) app clock.
//
//  5. PostgreSQL IS THE SOURCE OF TRUTH. No cache or in-memory state decides who owns a seat.
//
// `channel` selects a policy from reservationPolicy.js. The code below has no
// channel-specific branches except those policy values.

const db = require('../config/database');
const AppError = require('../utils/AppError');
const { CHANNEL_POLICIES } = require('../config/reservationPolicy');
const { uniqueIds, sortIds } = require('../utils/ids');
const inventory = require('../repositories/seatInventoryRepository');
const holdRepository = require('../repositories/holdRepository');
const bookingRepository = require('../repositories/bookingRepository');
const outbox = require('../repositories/outboxRepository');

const unprocessable = (message) => new AppError(message, 422, [{ field: 'showSeatIds', message }]);

// Can this seat row be claimed right now? (Called while we hold its row lock.)
function isClaimable(seat, ownPreviousHoldId, now) {
  if (seat.status === 'AVAILABLE') return true;

  if (seat.status === 'HELD') {
    // The user's own earlier selection can be re-selected or replaced.
    if (ownPreviousHoldId && String(seat.holdId) === String(ownPreviousHoldId)) return true;
    // Someone else's hold whose time has run out is fair game: we reclaim it right here,
    // so correctness never depends on the sweeper having run.
    return seat.lockedUntil.getTime() <= now.getTime();
  }

  return false; // BOOKED or BLOCKED
}

function seatsUnavailableError(seats) {
  const labels = seats.map((seat) => `${seat.rowLabel}${seat.seatNumber}`);
  const message =
    `${labels.join(', ')} ${labels.length === 1 ? 'is' : 'are'} no longer available. ` +
    'Please choose different seats.';

  return new AppError(
    message,
    409,
    seats.map((seat, index) => ({
      field: 'showSeatIds',
      message: `Seat ${labels[index]} is not available.`,
      showSeatId: seat.id,
      label: labels[index],
    })),
    'SEATS_UNAVAILABLE'
  );
}

/**
 * Reserve seats.
 *
 * @param showId        show id
 * @param showSeatIds   ids of the show_seats rows (from the seat map)
 * @param userId        the account that owns the hold (the customer, or the box-office operator)
 * @param channel       'ONLINE' | 'BOX_OFFICE'. Decided by the ROUTE, never by the request body.
 * @param ttlSecondsOverride  tests only
 */
async function holdSeats({ showId, showSeatIds, userId, channel = 'ONLINE', ttlSecondsOverride }) {
  const policy = CHANNEL_POLICIES[channel];
  if (!policy) {
    throw new AppError('Unknown booking channel.', 400);
  }

  const requestedIds = uniqueIds(showSeatIds || []);
  if (requestedIds.length === 0) {
    throw unprocessable('Choose at least one seat.');
  }
  if (requestedIds.length > policy.maxSeatsPerHold) {
    throw unprocessable(`You can hold at most ${policy.maxSeatsPerHold} seats at a time.`);
  }

  const ttlSeconds = ttlSecondsOverride || policy.holdTtlSeconds;

  let holdId;
  try {
    holdId = await db.withTransaction(async (client) => {
      // 1. Is the show on sale? (Fail fast, before locking anything.)
      const show = await inventory.findShowForSale(showId, policy.salesCloseMinutesBeforeStart, client);
      if (!show || !show.visible) {
        throw new AppError('Show not found.', 404);
      }
      if (show.status !== 'SCHEDULED') {
        throw new AppError('This show is not available for booking.', 409, null, 'SHOW_NOT_ON_SALE');
      }
      if (!show.salesOpen) {
        throw new AppError('Booking for this show has closed.', 409, null, 'SALES_CLOSED');
      }

      // 2. A customer's requests are handled one at a time (double clicks, two tabs).
      if (policy.replaceExistingHold) {
        await inventory.lockUserShow(userId, showId, channel, client);
      }

      // 3. Does this customer already hold seats for this show? Choosing again REPLACES
      //    that hold, so both the old and the new seats take part in the locking below.
      const previous = policy.replaceExistingHold
        ? await holdRepository.findActiveHold({ userId, showId, channel }, client)
        : null;
      const previousSeatIds = previous ? await holdRepository.listHoldSeatIds(previous.id, client) : [];

      // 4. LOCK every involved seat row, in ascending id order.
      const lockIds = sortIds(uniqueIds([...requestedIds, ...previousSeatIds]));
      const locked = await inventory.lockShowSeats(showId, lockIds, client);
      const lockedById = new Map(locked.map((seat) => [String(seat.id), seat]));

      const missing = requestedIds.filter((id) => !lockedById.has(id));
      if (missing.length > 0) {
        throw unprocessable('Some of those seats do not belong to this show.');
      }

      // A hold that already has a booking waiting for payment is not silently replaced:
      // the customer might be paying for it right now (in another tab, or in the payment
      // window). They must finish or cancel that booking first.
      if (previous) {
        const pending = await bookingRepository.findPendingByHold(previous.id, client);
        if (pending) {
          throw new AppError(
            `You have a booking awaiting payment (${pending.reference}). Complete or cancel it before choosing other seats.`,
            409,
            null,
            'BOOKING_IN_PROGRESS'
          );
        }
      }

      // 5. With the locks held, ask the database what time it is and check every seat.
      const now = await inventory.databaseNow(client);
      const requestedSeats = requestedIds.map((id) => lockedById.get(id));
      const unavailable = requestedSeats.filter((seat) => !isClaimable(seat, previous && previous.id, now));
      if (unavailable.length > 0) {
        throw seatsUnavailableError(unavailable); // rolls everything back: all or nothing
      }

      // 6. Create the new hold and claim the seats. The price on each row is frozen from
      //    now until the hold ends, because the row is HELD and nobody else may change it.
      const expiresAt = new Date(now.getTime() + ttlSeconds * 1000);
      

      let freedIds = [];
      if (previous) {
        freedIds = await inventory.freeSeatsOfHold(previous.id, requestedIds, client);
        await holdRepository.setStatusIfActive(previous.id, 'RELEASED', client);
      }
      const newHoldId = await holdRepository.insertHold({ userId, showId, channel, expiresAt }, client);

      await inventory.markHeld(requestedIds, newHoldId, expiresAt, client);

      // 7. Tell the world, atomically with the change (published to browsers in V2).
      await outbox.add(
        {
          aggregateType: 'show',
          aggregateId: showId,
          eventType: 'seats.held',
          payload: { holdId: newHoldId, showSeatIds: requestedIds, expiresAt, channel },
        },
        client
      );
      if (freedIds.length > 0) {
        await outbox.add(
          {
            aggregateType: 'show',
            aggregateId: showId,
            eventType: 'seats.released',
            payload: { holdId: previous.id, showSeatIds: freedIds, reason: 'replaced' },
          },
          client
        );
      }

      return newHoldId;
    });
  } catch (err) {
    // Safety net behind the advisory lock: the database itself refuses two active online holds.
    if (err.code === '23505' && err.constraint === 'uq_seat_holds_active_online_user_show') {
      throw new AppError('Your selection is still being updated. Please try again.', 409, null, 'HOLD_CONFLICT');
    }
    throw err;
  }

  return holdRepository.getHoldDetails(holdId);
}

// ----------------------------------------------------------------------
// Releasing
// ----------------------------------------------------------------------

// Ends a hold (as RELEASED by its owner, or EXPIRED by the sweeper) and frees its seats.
// Any booking still waiting for payment on that hold ends with it:
//   expired hold  -> booking EXPIRED        released hold -> booking FAILED (abandoned)
//
// Runs inside the caller's transaction. Returns null when there was nothing to do, which
// makes releasing IDEMPOTENT: doing it twice is harmless.
//
// LOCK ORDER: seat rows first (ascending id), THEN the hold row, THEN the booking.
// holdSeats() and confirmBooking() use the same order, so none of them can deadlock another.
async function releaseInternal(client, holdId, finalStatus, reason) {
  const seatIds = sortIds(await holdRepository.listHoldSeatIds(holdId, client));
  if (seatIds.length > 0) {
    await inventory.lockSeatsById(seatIds, client);
  }

  const hold = await holdRepository.findById(holdId, { lock: true, executor: client });
  if (!hold || hold.status !== 'ACTIVE') {
    return null;
  }

  const freedIds = await inventory.freeSeatsOfHold(holdId, [], client);
  await holdRepository.setStatusIfActive(holdId, finalStatus, client);
  await bookingRepository.markEndedByHold(holdId, finalStatus === 'EXPIRED' ? 'EXPIRED' : 'FAILED', client);

  if (freedIds.length > 0) {
    await outbox.add(
      {
        aggregateType: 'show',
        aggregateId: hold.showId,
        eventType: 'seats.released',
        payload: { holdId, showSeatIds: freedIds, reason },
      },
      client
    );
  }

  return { holdId, showId: hold.showId, freedCount: freedIds.length };
}

// A hold that isn't yours "doesn't exist": the same 404 as a made-up id.
async function getOwnedHold(holdId, userId) {
  const details = await holdRepository.getHoldDetails(holdId);
  if (!details || String(details.userId) !== String(userId)) {
    throw new AppError('Hold not found.', 404);
  }
  return details;
}

async function getHold({ holdId, userId }) {
  return getOwnedHold(holdId, userId);
}

async function releaseHold({ holdId, userId }) {
  await getOwnedHold(holdId, userId); // ownership check first
  await db.withTransaction((client) => releaseInternal(client, holdId, 'RELEASED', 'released'));
  return getOwnedHold(holdId, userId);
}

// Called by the background sweeper. Each hold is handled in its own transaction, and
// re-checks that it's still ACTIVE once it holds the locks, so several sweepers (or a user
// pressing "release" at the same moment) can't conflict.
async function expireDueHolds(batchSize = 100) {
  const dueIds = await holdRepository.findDueHolds(batchSize);

  let expired = 0;
  for (const holdId of dueIds) {
    const result = await db.withTransaction((client) => releaseInternal(client, holdId, 'EXPIRED', 'expired'));
    if (result) expired += 1;
  }
  return expired;
}

module.exports = {
  holdSeats,
  getHold,
  releaseHold,
  expireDueHolds,
  // For the booking service, which must end a hold inside ITS OWN transaction.
  releaseHoldInTransaction: releaseInternal,
};