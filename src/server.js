// Entry point: verifies the database, starts the HTTP server and the background workers,
// and shuts everything down cleanly on Ctrl+C or a process signal.

const config = require('./config/environment');
const db = require('./config/database');
const app = require('./app');
const holdExpiryWorker = require('./workers/holdExpiryWorker');

let server;

async function start() {
  try {
    // Fail fast: if the DB is unreachable, don't pretend the app is healthy.
    const info = await db.checkConnection();
    console.log(`✅ PostgreSQL connected (database: ${info.db})`);

    server = app.listen(config.port, () => {
      console.log(`🚀 CineReserve running at http://localhost:${config.port} (${config.env})`);
    });

    holdExpiryWorker.start();
  } catch (err) {
    console.error('❌ Could not connect to PostgreSQL:', err.message);
    process.exit(1);
  }
}

// Stop accepting new requests, let in-flight ones finish, then close the DB pool.
async function shutdown(signal) {
  console.log(`\n${signal} received. Shutting down gracefully...`);

  await holdExpiryWorker.stop(); // waits for a sweep that is already running

  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  await db.closePool();

  console.log('👋 Shutdown complete.');
  process.exit(0);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

// Last-resort safety nets. Log, then exit; the process state is unreliable after these.
process.on('unhandledRejection', (reason) => {
  console.error('Unhandled promise rejection:', reason);
  process.exit(1);
});
process.on('uncaughtException', (err) => {
  console.error('Uncaught exception:', err);
  process.exit(1);
});

start();