// A custom error for failures we EXPECT (bad input, not found, forbidden...).
// `isOperational` lets the error handler tell these apart from real bugs.

class AppError extends Error {
  constructor(message, statusCode = 500) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.isOperational = true;
    Error.captureStackTrace(this, this.constructor);
  }
}

module.exports = AppError;