// Validates ids that come from URLs such as /api/movies/:id.
// Anything that isn't plain digits is treated as "not found" rather than sent to the database.

const AppError = require('./AppError');

function parseIdParam(value, label = 'Resource') {
  if (typeof value !== 'string' || !/^\d{1,18}$/.test(value)) {
    throw new AppError(`${label} not found.`, 404);
  }
  return value;
}

module.exports = { parseIdParam };