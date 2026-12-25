// Validates ids that come from URLs such as /api/movies/:id.
// Anything that isn't the expected shape is treated as "not found" rather than being sent
// to the database.

const AppError = require('./AppError');

// Numeric ids (BIGINT columns).
function parseIdParam(value, label = 'Resource') {
  if (typeof value !== 'string' || !/^\d{1,18}$/.test(value)) {
    throw new AppError(`${label} not found.`, 404);
  }
  return value;
}

// UUID ids (seat holds).
function parseUuidParam(value, label = 'Resource') {
  const pattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (typeof value !== 'string' || !pattern.test(value)) {
    throw new AppError(`${label} not found.`, 404);
  }
  return value.toLowerCase();
}

// Booking references such as CR-7K2M9QX4 (the customer-facing id of a booking).
function parseReferenceParam(value) {
  const reference = typeof value === 'string' ? value.toUpperCase() : '';
  if (!/^CR-[A-Z0-9]{8}$/.test(reference)) {
    throw new AppError('Booking not found.', 404);
  }
  return reference;
}

module.exports = { parseIdParam, parseUuidParam, parseReferenceParam };