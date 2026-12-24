// The scheduling maths. PURE functions: no database, no Express. Easy to unit-test.
//
// A show OCCUPIES its screen from `startTime` until `blockedUntil`:
//
//   startTime            endTime                 blockedUntil
//      |<---- movie ---->|<--- interval --->|<-- cleaning -->|
//      10:00                          12:45                  13:05
//
// The interval is half-open: [startTime, blockedUntil). A show may start at the exact moment
// the previous one's blocked time ends.

const MS_PER_MINUTE = 60 * 1000;

// Two intervals overlap when  start1 < end2  AND  start2 < end1.
// (Times can be Dates or numbers; < compares both correctly.)
function hasOverlap(start1, end1, start2, end2) {
  return start1 < end2 && start2 < end1;
}

// Works out the three important instants of a show.
function calculateShowTimes({ startTime, durationMinutes, intervalMinutes, cleaningMinutes }) {
  const endTime = new Date(startTime.getTime() + (durationMinutes + intervalMinutes) * MS_PER_MINUTE);
  const blockedUntil = new Date(endTime.getTime() + cleaningMinutes * MS_PER_MINUTE);
  return { startTime, endTime, blockedUntil };
}

// Which of the existing shows collide with the candidate?
// candidate / existing shows both need `startTime` and `blockedUntil`.
function findConflicts(candidate, existingShows) {
  return existingShows.filter((show) =>
    hasOverlap(
      candidate.startTime.getTime(),
      candidate.blockedUntil.getTime(),
      show.startTime.getTime(),
      show.blockedUntil.getTime()
    )
  );
}

// Is a start time (minutes since midnight) inside the theatre's opening hours?
// Handles theatres that close after midnight (opens 10:00, closes 02:00).
function isWithinOperatingHours(minuteOfDay, opensMinute, closesMinute) {
  if (opensMinute <= closesMinute) {
    return minuteOfDay >= opensMinute && minuteOfDay <= closesMinute;
  }
  return minuteOfDay >= opensMinute || minuteOfDay <= closesMinute;
}

module.exports = { hasOverlap, calculateShowTimes, findConflicts, isWithinOperatingHours };