// SQL for the append-only audit_logs table (the database refuses UPDATE and DELETE on it).
// `record` takes an optional executor so the log entry can join the SAME transaction as
// the change it describes: either both happen or neither does.

const db = require('../config/database');

const run = (executor) => executor || db;

async function record({ actorId, action, entityType, entityId, details = {}, ipAddress = null }, executor) {
  await run(executor).query(
    `INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, details, ip_address)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6)`,
    [actorId, action, entityType, String(entityId), JSON.stringify(details), ipAddress]
  );
}

async function list({ entityType, action }, { limit, offset }) {
  const params = [];
  const conditions = [];
  const add = (value) => {
    params.push(value);
    return `$${params.length}`;
  };

  if (entityType) conditions.push(`a.entity_type = ${add(entityType)}`);
  if (action) conditions.push(`a.action = ${add(action)}`);
  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  const [countResult, listResult] = await Promise.all([
    db.query(`SELECT COUNT(*) AS total FROM audit_logs a ${where}`, params),
    db.query(
      `SELECT a.id, a.action, a.entity_type, a.entity_id, a.details, a.ip_address, a.created_at,
              u.name AS actor_name, u.email AS actor_email
       FROM audit_logs a
       LEFT JOIN users u ON u.id = a.actor_id
       ${where}
       ORDER BY a.id DESC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, offset]
    ),
  ]);

  return {
    total: Number(countResult.rows[0].total),
    logs: listResult.rows.map((row) => ({
      id: row.id,
      action: row.action,
      entityType: row.entity_type,
      entityId: row.entity_id,
      details: row.details,
      ipAddress: row.ip_address,
      createdAt: row.created_at,
      actor: row.actor_email ? { name: row.actor_name, email: row.actor_email } : null,
    })),
  };
}

module.exports = { record, list };