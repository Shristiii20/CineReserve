// Builds and configures the Express application.
// It does NOT start listening; server.js does that. Keeping them separate
// lets tests (Supertest) import the app without opening a port.

const path = require('path');
const express = require('express');
const helmet = require('helmet');
const morgan = require('morgan');
const cookieParser = require('cookie-parser');

const config = require('./config/environment');
const { formatRupees, formatDateTime } = require('./utils/format');
const healthRoutes = require('./routes/healthRoutes');
const authRoutes = require('./routes/authRoutes');
const userRoutes = require('./routes/userRoutes');
const movieRoutes = require('./routes/movieRoutes');
const watchlistRoutes = require('./routes/watchlistRoutes');
const showRoutes = require('./routes/showRoutes');
const holdRoutes = require('./routes/holdRoutes');
const bookingRoutes = require('./routes/bookingRoutes');
const ownerRoutes = require('./routes/ownerRoutes');
const adminRoutes = require('./routes/adminRoutes');
const pageRoutes = require('./routes/pageRoutes');
const { attachUser } = require('./middleware/authenticate');
const { notFoundHandler, errorHandler } = require('./middleware/errorHandler');

const app = express();

// ---------- View engine (EJS) ----------
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, '..', 'views'));

// Helpers available inside every EJS template.
app.locals.formatRupees = formatRupees;       // 25000 (paise) -> "₹250"
app.locals.formatDateTime = formatDateTime;   // Date -> "Fri, 25 Dec, 6:00 pm" (India time)

// ---------- Security headers ----------
// CSP allows our own files plus Google Fonts and jsDelivr (Bootstrap CDN, used later).
// Helmet also sets Referrer-Policy: no-referrer, which stops one-time tokens in URLs
// (verify / reset links) from leaking to other sites.
app.use(
  helmet({
    contentSecurityPolicy: {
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

// ---------- Identify the logged-in user (if any) ----------
// Runs after static files so CSS/JS requests never trigger a database lookup.
app.use(attachUser);

// ---------- Routes ----------
app.use('/api/health', healthRoutes);
app.use('/api/auth', authRoutes);
app.use('/api/users', userRoutes);
app.use('/api/movies', movieRoutes);
app.use('/api/watchlist', watchlistRoutes);
app.use('/api/shows', showRoutes);
app.use('/api/holds', holdRoutes);
app.use('/api/bookings', bookingRoutes);
app.use('/api/owner', ownerRoutes);
app.use('/api/admin', adminRoutes);
app.use('/', pageRoutes);

// ---------- Error handling (must be LAST) ----------
app.use(notFoundHandler);
app.use(errorHandler);

module.exports = app;