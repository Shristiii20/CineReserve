// Date helpers shared across the app.
//
// RULE OF THUMB: the database and the server work with exact instants (UTC). Only at the
// edges (reading what an owner typed, showing times back) do we convert to Indian time.
// India has no daylight saving, so IST is always UTC+05:30.

const IST_TIMEZONE = 'Asia/Kolkata';
const IST_OFFSET = '+05:30';

// "2026-02-31" matches the YYYY-MM-DD pattern but isn't a real day.
function isRealDate(value) {
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

// Combines "2026-12-25" + "14:30" (typed in Indian time) into one exact instant.
function istDateTimeToUtc(date, time) {
  return new Date(`${date}T${time}:00${IST_OFFSET}`);
}

// Today's date in India as YYYY-MM-DD. (The "en-CA" locale happens to print dates that way.)
function todayInIst() {
  return new Date().toLocaleDateString('en-CA', { timeZone: IST_TIMEZONE });
}

// "YYYY-MM-DD" plus or minus some days.
function addDays(date, days) {
  const result = new Date(`${date}T00:00:00Z`);
  result.setUTCDate(result.getUTCDate() + days);
  return result.toISOString().slice(0, 10);
}

// An instant as "YYYY-MM-DD HH:MM" in Indian time (the "sv-SE" locale prints that shape).
function toIstLocal(value) {
  return value.toLocaleString('sv-SE', { timeZone: IST_TIMEZONE }).slice(0, 16);
}

// "1:03 pm" in Indian time.
function formatIstTime(value) {
  return new Intl.DateTimeFormat('en-IN', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    timeZone: IST_TIMEZONE,
  }).format(value);
}

// "14:30" -> 870 (minutes since midnight)
function toMinutes(hhmm) {
  const [hours, minutes] = hhmm.split(':').map(Number);
  return hours * 60 + minutes;
}

module.exports = {
  IST_TIMEZONE,
  isRealDate,
  istDateTimeToUtc,
  todayInIst,
  addDays,
  toIstLocal,
  formatIstTime,
  toMinutes,
};