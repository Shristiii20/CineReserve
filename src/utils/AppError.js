// A custom error for failures we EXPECT (bad input, not found, forbidden...).
// `isOperational` lets the error handler tell these apart from real bugs.
// `details` can carry extra info, e.g. a list of field-level validation errors.

class AppError extends Error {
  constructor(message, statusCode = 500, details = null) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.details = details;
    this.isOperational = true;
    Error.captureStackTrace(this, this.constructor);
  }
}

module.exports = AppError;