// Minimal migration runner using plain pg (no ORM, no extra library).
//
//   npm run migrate          -> apply all pending migrations
//   npm run migrate:status   -> show which migrations are applied / pending
//
// Rules:
//  - Files live in database/migrations and are named 001_xxx.sql, 002_xxx.sql ...
//  - Each file runs inside its own transaction (PostgreSQL supports transactional DDL),
//    so a failing migration leaves NO half-built tables behind.
//  - Applied files are recorded with a checksum. NEVER edit an applied migration;
//    create a new one instead. The runner refuses to continue if an old one changed.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const db = require('../src/config/database');

const MIGRATIONS_DIR = path.join(__dirname, 'migrations');
const ADVISORY_LOCK_ID = 727274; // arbitrary number; same on every runner so they exclude each other

// Normalise line endings so a Windows (CRLF) checkout and a Linux (LF) checkout
// produce the same checksum.
function readMigration(file) {
  const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8').replace(/\r\n/g, '\n');
  const checksum = crypto.createHash('sha256').update(sql).digest('hex');
  return { sql, checksum };
}

function listMigrationFiles() {
  return fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((file) => /^\d+_.+\.sql$/.test(file))
    .sort(); // zero-padded numbers sort correctly as plain strings
}

async function ensureMigrationsTable(client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id          INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      filename    TEXT        NOT NULL UNIQUE,
      checksum    TEXT        NOT NULL,
      applied_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
}

async function getAppliedMigrations(client) {
  const result = await client.query('SELECT filename, checksum FROM schema_migrations');
  return new Map(result.rows.map((row) => [row.filename, row.checksum]));
}

async function migrateUp() {
  const client = await db.pool.connect();

  try {
    // Session-level advisory lock: if two deploys run migrations at the same time,
    // the second one waits here instead of applying the same file twice.
    await client.query('SELECT pg_advisory_lock($1)', [ADVISORY_LOCK_ID]);

    await ensureMigrationsTable(client);
    const applied = await getAppliedMigrations(client);
    const files = listMigrationFiles();

    let appliedNow = 0;

    for (const file of files) {
      const { sql, checksum } = readMigration(file);

      if (applied.has(file)) {
        if (applied.get(file) !== checksum) {
          throw new Error(
            `Migration ${file} was modified after being applied. ` +
              'Never edit an applied migration; create a new one instead.'
          );
        }
        continue; // already applied and unchanged
      }

      console.log(`⏳ Applying ${file}`);

      try {
        await client.query('BEGIN');
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (filename, checksum) VALUES ($1, $2)', [
          file,
          checksum,
        ]);
        await client.query('COMMIT');
        console.log(`✅ Applied ${file}`);
        appliedNow += 1;
      } catch (err) {
        await client.query('ROLLBACK');
        throw new Error(`Migration ${file} failed: ${err.message}`);
      }
    }

    if (appliedNow === 0) {
      console.log('✅ Database is up to date. No pending migrations.');
    } else {
      console.log(`\n🎉 ${appliedNow} migration(s) applied.`);
    }
  } finally {
    try {
      await client.query('SELECT pg_advisory_unlock($1)', [ADVISORY_LOCK_ID]);
    } finally {
      client.release();
    }
  }
}

async function showStatus() {
  const client = await db.pool.connect();

  try {
    await ensureMigrationsTable(client);
    const applied = await getAppliedMigrations(client);
    const files = listMigrationFiles();

    console.log('Migration status:');
    for (const file of files) {
      console.log(`  [${applied.has(file) ? 'applied' : 'pending'}] ${file}`);
    }

    // Recorded in the DB but missing from the folder: someone deleted a file.
    for (const name of applied.keys()) {
      if (!files.includes(name)) {
        console.log(`  [missing file] ${name}`);
      }
    }
  } finally {
    client.release();
  }
}

async function main() {
  const command = process.argv[2] || 'up';

  try {
    if (command === 'up') {
      await migrateUp();
    } else if (command === 'status') {
      await showStatus();
    } else {
      console.error(`Unknown command "${command}". Use: up | status`);
      process.exitCode = 1;
    }
  } catch (err) {
    console.error(`❌ ${err.message}`);
    process.exitCode = 1;
  } finally {
    await db.closePool();
  }
}

main();