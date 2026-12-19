// A custom error for failures we EXPECT (bad input, not found, forbidden...).
// `isOperational` lets the error handler tell these apart from real bugs.
// `details`   : extra info, e.g. a list of field-level validation errors.
// `errorCode` : a machine-readable string (e.g. 'TOKEN_EXPIRED') so front-end code can
//               react without parsing human-readable messages.

class AppError extends Error {
  constructor(message, statusCode = 500, details = null, errorCode = null) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.details = details;
    this.errorCode = errorCode;
    this.isOperational = true;
    Error.captureStackTrace(this, this.constructor);
  }
}

module.exports = AppError;