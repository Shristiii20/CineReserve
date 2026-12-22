// SQL for cities (used by the "register a theatre" form).

const db = require('../config/database');

async function listAll() {
  const result = await db.query('SELECT id, name, state FROM cities ORDER BY name');
  return result.rows;
}

module.exports = { listAll };