// Centralised error handling: every error in the app ends up here.

const config = require('../config/environment');
const AppError = require('../utils/AppError');

// Runs when no route matched. It creates a 404 and forwards it to errorHandler.
function notFoundHandler(req, res, next) {
  next(new AppError(`Route not found: ${req.method} ${req.originalUrl}`, 404));
}

// Express recognises error handlers by their 4 arguments. Do not remove `next`.
// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  // If the response has already started, delegate to Express's default handler.
  if (res.headersSent) {
    return next(err);
  }

  const statusCode = err.statusCode || 500;

  // Unexpected errors (programming bugs) are logged in full.
  if (!err.isOperational) {
    console.error('Unexpected error:', err);
  }

  // Never leak internal details to users in production.
  const message =
    err.isOperational || !config.isProduction ? err.message : 'Something went wrong on our side.';

  // API clients get JSON, browsers get an HTML page.
  if (req.originalUrl.startsWith('/api')) {
    const body = { status: 'error', message };
    if (err.errorCode) {
      body.code = err.errorCode; // e.g. 'TOKEN_EXPIRED'
    }
    if (err.details) {
      body.errors = err.details; // e.g. [{ field: 'email', message: '...' }]
    }
    return res.status(statusCode).json(body);
  }

  return res.status(statusCode).render('error', {
    title: `Error ${statusCode}`,
    statusCode,
    message,
  });
}

module.exports = { notFoundHandler, errorHandler };