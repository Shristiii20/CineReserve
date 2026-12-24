// The transactional outbox: events are written in the SAME transaction as the change they
// describe, so an event exists if and only if the change committed.
//
// A background worker will publish these to browsers (Socket.IO) in V2. Until that worker
// exists the rows simply accumulate; they are tiny, and you can clear test data with
//   DELETE FROM outbox_events;

const db = require('../config/database');

const run = (executor) => executor || db;

async function add({ aggregateType, aggregateId, eventType, payload }, executor) {
  await run(executor).query(
    `INSERT INTO outbox_events (aggregate_type, aggregate_id, event_type, payload)
     VALUES ($1, $2, $3, $4::jsonb)`,
    [aggregateType, String(aggregateId), eventType, JSON.stringify(payload)]
  );
}

module.exports = { add };