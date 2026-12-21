// SQL for theatres. Admin approval now; the theatre-owner functions arrive in Step 4C.

const db = require('../config/database');

const run = (executor) => executor || db;

function toAdminTheatre(row) {
  return {
    id: row.id,
    name: row.name,
    address: row.address,
    city: row.city,
    state: row.state,
    approvalStatus: row.approval_status,
    isActive: row.is_active,
    screenCount: Number(row.screen_count),
    createdAt: row.created_at,
    owner: { id: row.owner_id, name: row.owner_name, email: row.owner_email },
  };
}

async function listForAdmin({ status }, { limit, offset }) {
  // `$1::approval_status IS NULL` makes the status filter optional in a single query.
  const filterParam = status || null;

  const [countResult, listResult] = await Promise.all([
    db.query(
      `SELECT COUNT(*) AS total
       FROM theatres t
       WHERE ($1::approval_status IS NULL OR t.approval_status = $1::approval_status)`,
      [filterParam]
    ),
    db.query(
      `SELECT t.id, t.name, t.address, t.approval_status, t.is_active, t.created_at,
              c.name AS city, c.state,
              u.id AS owner_id, u.name AS owner_name, u.email AS owner_email,
              (SELECT COUNT(*) FROM screens sc WHERE sc.theatre_id = t.id) AS screen_count
       FROM theatres t
       JOIN cities c ON c.id = t.city_id
       JOIN users u  ON u.id = t.owner_id
       WHERE ($1::approval_status IS NULL OR t.approval_status = $1::approval_status)
       ORDER BY (t.approval_status = 'PENDING') DESC, t.created_at DESC, t.id DESC
       LIMIT $2 OFFSET $3`,
      [filterParam, limit, offset]
    ),
  ]);

  return {
    total: Number(countResult.rows[0].total),
    theatres: listResult.rows.map(toAdminTheatre),
  };
}

// Locks the theatre row so two admins clicking Approve/Reject at once are handled one by one.
async function findByIdForUpdate(id, executor) {
  const result = await run(executor).query(
    'SELECT id, owner_id, name, approval_status FROM theatres WHERE id = $1 FOR UPDATE',
    [id]
  );
  const row = result.rows[0];
  if (!row) return null;
  return { id: row.id, ownerId: row.owner_id, name: row.name, approvalStatus: row.approval_status };
}

async function setApprovalStatus(id, status, executor) {
  await run(executor).query('UPDATE theatres SET approval_status = $2 WHERE id = $1', [id, status]);
}

module.exports = { listForAdmin, findByIdForUpdate, setApprovalStatus };