// SQL for in-app notifications. (A bell icon in the navbar will read these later.)

const db = require('../config/database');

const run = (executor) => executor || db;

async function create({ userId, type, title, body, data = {} }, executor) {
  await run(executor).query(
    `INSERT INTO notifications (user_id, type, title, body, data)
     VALUES ($1, $2, $3, $4, $5::jsonb)`,
    [userId, type, title, body, JSON.stringify(data)]
  );
}

module.exports = { create };