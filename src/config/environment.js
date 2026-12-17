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

const config = Object.freeze({
  env: process.env.NODE_ENV || 'development',
  isProduction: process.env.NODE_ENV === 'production',
  port: parseInt(process.env.PORT, 10) || 3000,
  db: {
    host: process.env.DB_HOST,
    port: parseInt(process.env.DB_PORT, 10),
    database: process.env.DB_NAME,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
  },
  jwt: {
    accessSecret: process.env.JWT_ACCESS_SECRET,
    accessExpiresInSeconds: parseInt(process.env.JWT_ACCESS_EXPIRES_IN_SECONDS, 10) || 3600,
    issuer: 'cinereserve',
  },
  bcryptRounds: parseInt(process.env.BCRYPT_ROUNDS, 10) || 12,
});

module.exports = config;