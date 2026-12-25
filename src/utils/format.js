// Formatting helpers for the HTML pages.

const { IST_TIMEZONE } = require('./dates');

// 25000 (paise) -> "₹250", 44550 -> "₹445.50"
function formatRupees(paise) {
  const rupees = Number(paise) / 100;
  const formatted = new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: Number.isInteger(rupees) ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(rupees);
  return `₹${formatted}`;
}

// A moment as "Fri, 25 Dec, 6:00 pm" in Indian time.
function formatDateTime(value) {
  return new Intl.DateTimeFormat('en-IN', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    timeZone: IST_TIMEZONE,
  }).format(new Date(value));
}

module.exports = { formatRupees, formatDateTime };