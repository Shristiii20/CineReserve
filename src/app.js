// Builds and configures the Express application.
// It does NOT start listening; server.js does that. Keeping them separate
// lets tests (Supertest) import the app without opening a port.

const path = require('path');
const express = require('express');
const helmet = require('helmet');
const morgan = require('morgan');
const cookieParser = require('cookie-parser');

const config = require('./config/environment');
const healthRoutes = require('./routes/healthRoutes');
const pageRoutes = require('./routes/pageRoutes');
const { notFoundHandler, errorHandler } = require('./middleware/errorHandler');

const app = express();

// ---------- View engine (EJS) ----------
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, '..', 'views'));

// ---------- Security headers ----------
// CSP allows our own files plus Google Fonts and jsDelivr (Bootstrap CDN, used later).
app.use(
  helmet({
    contentSecurityPolicy: {
      useDirectives: undefined,
      useDefaults: true,
      directives: {
        'default-src': ["'self'"],
        'style-src': ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com', 'https://cdn.jsdelivr.net'],
        'font-src': ["'self'", 'https://fonts.gstatic.com'],
        'script-src': ["'self'", 'https://cdn.jsdelivr.net'],
        'img-src': ["'self'", 'data:', 'https:'],
        'connect-src': ["'self'", 'ws:', 'wss:'], // WebSockets (Socket.IO) later
        // Helmet's default would force http -> https, which breaks localhost.
        'upgrade-insecure-requests': null,
      },
    },
  })
);

// ---------- Request logging (dev only) ----------
if (!config.isProduction) {
  app.use(morgan('dev'));
}

// ---------- Body & cookie parsing ----------
app.use(express.json());                         // JSON bodies (API clients)
app.use(express.urlencoded({ extended: true })); // HTML form bodies
app.use(cookieParser());

// ---------- Static files (CSS, client JS, images) ----------
app.use(express.static(path.join(__dirname, '..', 'public')));

// ---------- Routes ----------
app.use('/api/health', healthRoutes);
app.use('/', pageRoutes);

// ---------- Error handling (must be LAST) ----------
app.use(notFoundHandler);
app.use(errorHandler);

module.exports = app;