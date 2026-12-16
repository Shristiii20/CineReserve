// Runs every file in database/seeds in order, all inside ONE transaction:
// either all demo data is inserted or none is.
//
//   npm run seed
//
// Seeds are idempotent (ON CONFLICT ... DO NOTHING), so running twice is safe.

const fs = require('fs');
const path = require('path');
const config = require('../src/config/environment');
const db = require('../src/config/database');

const SEEDS_DIR = path.join(__dirname, 'seeds');

async function main() {
  // Demo accounts with a known password must never reach production.
  if (config.isProduction) {
    console.error('❌ Refusing to run seeds when NODE_ENV=production.');
    process.exit(1);
  }

  const files = fs
    .readdirSync(SEEDS_DIR)
    .filter((file) => /^\d+_.+\.js$/.test(file))
    .sort();

  try {
    await db.withTransaction(async (client) => {
      for (const file of files) {
        console.log(`🌱 ${file}`);
        const { seed } = require(path.join(SEEDS_DIR, file));
        await seed(client);
      }
    });
    console.log('\n✅ Seeding complete.');
  } catch (err) {
    console.error(`❌ Seeding failed (everything rolled back): ${err.message}`);
    process.exitCode = 1;
  } finally {
    await db.closePool();
  }
}

main();