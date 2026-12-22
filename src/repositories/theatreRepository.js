// SQL for theatres: the admin approval side and the theatre-owner side.
//
// OWNERSHIP RULE: every owner-side query filters on owner_id IN THE SQL ITSELF
// (WHERE t.id = $1 AND t.owner_id = $2). A theatre that belongs to someone else simply
// "doesn't exist" for you, so you can't even tell whether the id is real.

const db = require('../config/database');

const run = (executor) => executor || db;

// ----------------------------------------------------------------------
// Admin side
// ----------------------------------------------------------------------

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

// ----------------------------------------------------------------------
// Owner side
// ----------------------------------------------------------------------

// Times are stored as TIME ('09:00:00'); the UI wants 'HH:MM'.
const OWNER_COLUMNS = `
  t.id, t.name, t.address, t.amenities, t.approval_status, t.is_active, t.city_id,
  to_char(t.opens_at, 'HH24:MI')  AS opens_at,
  to_char(t.closes_at, 'HH24:MI') AS closes_at,
  c.name AS city, c.state`;

// Only these keys may become columns in UPDATE ... SET (fixed whitelist, never user input).
const OWNER_COLUMN_MAP = {
  name: 'name',
  address: 'address',
  amenities: 'amenities',
  opensAt: 'opens_at',
  closesAt: 'closes_at',
};

function toOwnerTheatre(row) {
  return {
    id: row.id,
    name: row.name,
    address: row.address,
    amenities: row.amenities,
    opensAt: row.opens_at,
    closesAt: row.closes_at,
    approvalStatus: row.approval_status,
    isActive: row.is_active,
    cityId: row.city_id,
    city: row.city,
    state: row.state,
  };
}

async function create({ ownerId, cityId, name, address, amenities, opensAt, closesAt }, executor) {
  const result = await run(executor).query(
    `INSERT INTO theatres (owner_id, city_id, name, address, amenities, opens_at, closes_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING id`,
    [ownerId, cityId, name, address, amenities, opensAt, closesAt]
  );
  return result.rows[0].id;
}

async function listByOwner(ownerId) {
  const result = await db.query(
    `SELECT t.id, t.name, t.address, t.approval_status, t.is_active,
            c.name AS city, c.state,
            (SELECT COUNT(*) FROM screens sc WHERE sc.theatre_id = t.id) AS screen_count,
            (SELECT COALESCE(SUM(sc.capacity), 0) FROM screens sc WHERE sc.theatre_id = t.id) AS total_seats
     FROM theatres t
     JOIN cities c ON c.id = t.city_id
     WHERE t.owner_id = $1
     ORDER BY t.created_at DESC, t.id DESC`,
    [ownerId]
  );

  // COUNT/SUM come back as strings from pg.
  return result.rows.map((row) => ({
    id: row.id,
    name: row.name,
    address: row.address,
    approvalStatus: row.approval_status,
    isActive: row.is_active,
    city: row.city,
    state: row.state,
    screenCount: Number(row.screen_count),
    totalSeats: Number(row.total_seats),
  }));
}

// Returns the theatre ONLY if it belongs to this owner (otherwise null).
async function findOwned(theatreId, ownerId, { lock = false, executor } = {}) {
  const result = await run(executor).query(
    `SELECT ${OWNER_COLUMNS}
     FROM theatres t
     JOIN cities c ON c.id = t.city_id
     WHERE t.id = $1 AND t.owner_id = $2
     ${lock ? 'FOR UPDATE OF t' : ''}`,
    [theatreId, ownerId]
  );
  return result.rows[0] ? toOwnerTheatre(result.rows[0]) : null;
}

async function updateColumns(theatreId, changes, executor) {
  const sets = [];
  const params = [theatreId];

  Object.entries(OWNER_COLUMN_MAP).forEach(([key, column]) => {
    if (changes[key] !== undefined) {
      params.push(changes[key]);
      sets.push(`${column} = $${params.length}`);
    }
  });

  if (sets.length === 0) return;
  await run(executor).query(`UPDATE theatres SET ${sets.join(', ')} WHERE id = $1`, params);
}

module.exports = {
  listForAdmin,
  findByIdForUpdate,
  setApprovalStatus,
  create,
  listByOwner,
  findOwned,
  updateColumns,
};