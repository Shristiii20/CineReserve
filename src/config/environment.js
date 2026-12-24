// Loads .env and exposes one validated, frozen config object.
// Every other file imports config from here instead of touching process.env directly,
// so a missing variable crashes the app at startup, not in the middle of a request.

require('dotenv').config({ quiet: true });

const REQUIRED_VARS = [
  'DB_HOST',
  'DB_PORT',
  'DB_NAME',
  'DB_USER',
  'DB_PASSWORD',
  'JWT_ACCESS_SECRET',
];

const missing = REQUIRED_VARS.filter((name) => !process.env[name]);
if (missing.length > 0) {
  console.error(`❌ Missing required environment variables: ${missing.join(', ')}`);
  console.error('   Check your .env file (see .env.example).');
  process.exit(1);
}

// A short secret can be brute-forced, which would let an attacker forge login tokens.
if (process.env.JWT_ACCESS_SECRET.length < 32) {
  console.error('❌ JWT_ACCESS_SECRET must be at least 32 characters long.');
  process.exit(1);
}

const isProduction = process.env.NODE_ENV === 'production';

// In production we must be able to send real emails with correct links.
if (isProduction && (!process.env.SMTP_HOST || !process.env.APP_BASE_URL)) {
  console.error('❌ SMTP_HOST and APP_BASE_URL are required when NODE_ENV=production.');
  process.exit(1);
}

const port = parseInt(process.env.PORT, 10) || 3000;

// 0 is a valid value here (it switches the sweeper off), so we can't use `|| default`.
const sweepSeconds = parseInt(process.env.HOLD_SWEEP_INTERVAL_SECONDS, 10);

const config = Object.freeze({
  env: process.env.NODE_ENV || 'development',
  isProduction,
  port,
  // Used to build links inside emails. No trailing slash.
  appBaseUrl: (process.env.APP_BASE_URL || `http://localhost:${port}`).replace(/\/+$/, ''),
  db: {
    host: process.env.DB_HOST,
    port: parseInt(process.env.DB_PORT, 10),
    database: process.env.DB_NAME,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    poolMax: parseInt(process.env.DB_POOL_MAX, 10) || 20,
  },
  jwt: {
    accessSecret: process.env.JWT_ACCESS_SECRET,
    accessExpiresInSeconds: parseInt(process.env.JWT_ACCESS_EXPIRES_IN_SECONDS, 10) || 900,
    issuer: 'cinereserve',
  },
  refreshToken: {
    expiresInDays: parseInt(process.env.REFRESH_TOKEN_EXPIRES_IN_DAYS, 10) || 7,
  },
  bcryptRounds: parseInt(process.env.BCRYPT_ROUNDS, 10) || 12,
  holds: {
    sweepIntervalSeconds: Number.isNaN(sweepSeconds) ? 30 : sweepSeconds,
  },
  mail: {
    from: process.env.MAIL_FROM || 'CineReserve <no-reply@cinereserve.test>',
    host: process.env.SMTP_HOST || null, // null in development = use the Ethereal fake inbox
    port: parseInt(process.env.SMTP_PORT, 10) || 587,
    user: process.env.SMTP_USER || null,
    pass: process.env.SMTP_PASS || null,
  },
});

module.exports = config;