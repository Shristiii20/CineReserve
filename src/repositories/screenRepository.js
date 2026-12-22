// SQL for screens. As with theatres, every owner-side lookup includes the ownership check
// IN the query (the screen's theatre must belong to this owner).

const db = require('../config/database');

const run = (executor) => executor || db;

// Fixed whitelist of updatable columns (never built from user input).
const COLUMN_MAP = {
  name: 'name',
  format: 'format',
  cleaningMinutes: 'cleaning_minutes',
  isActive: 'is_active',
};

function toScreen(row) {
  return {
    id: row.id,
    theatreId: row.theatre_id,
    theatreName: row.theatre_name,
    approvalStatus: row.approval_status,
    name: row.name,
    format: row.format,
    capacity: row.capacity,
    cleaningMinutes: row.cleaning_minutes,
    isActive: row.is_active,
  };
}

async function create({ theatreId, name, format, cleaningMinutes }, executor) {
  const result = await run(executor).query(
    `INSERT INTO screens (theatre_id, name, format, cleaning_minutes)
     VALUES ($1, $2, $3, $4)
     RETURNING id`,
    [theatreId, name, format, cleaningMinutes]
  );
  return result.rows[0].id;
}

// Returns the screen ONLY if its theatre belongs to this owner (otherwise null).
async function findOwned(screenId, ownerId, { lock = false, executor } = {}) {
  const result = await run(executor).query(
    `SELECT sc.id, sc.theatre_id, sc.name, sc.format, sc.capacity, sc.cleaning_minutes, sc.is_active,
            t.name AS theatre_name, t.approval_status
     FROM screens sc
     JOIN theatres t ON t.id = sc.theatre_id
     WHERE sc.id = $1 AND t.owner_id = $2
     ${lock ? 'FOR UPDATE OF sc' : ''}`,
    [screenId, ownerId]
  );
  return result.rows[0] ? toScreen(result.rows[0]) : null;
}

async function listByTheatre(theatreId) {
  const result = await db.query(
    `SELECT sc.id, sc.name, sc.format, sc.capacity, sc.cleaning_minutes, sc.is_active,
            (SELECT COUNT(*) FROM shows s
             WHERE s.screen_id = sc.id AND s.status = 'SCHEDULED' AND s.start_time > NOW()) AS upcoming_shows
     FROM screens sc
     WHERE sc.theatre_id = $1
     ORDER BY sc.name`,
    [theatreId]
  );

  return result.rows.map((row) => ({
    id: row.id,
    name: row.name,
    format: row.format,
    capacity: row.capacity,
    cleaningMinutes: row.cleaning_minutes,
    isActive: row.is_active,
    upcomingShows: Number(row.upcoming_shows),
  }));
}

// Every show this screen has EVER had (any status, any date).
async function countShows(screenId, executor) {
  const result = await run(executor).query('SELECT COUNT(*) AS total FROM shows WHERE screen_id = $1', [screenId]);
  return Number(result.rows[0].total);
}

async function countUpcomingShows(screenId, executor) {
  const result = await run(executor).query(
    `SELECT COUNT(*) AS total FROM shows
     WHERE screen_id = $1 AND status = 'SCHEDULED' AND start_time > NOW()`,
    [screenId]
  );
  return Number(result.rows[0].total);
}

async function updateColumns(screenId, changes, executor) {
  const sets = [];
  const params = [screenId];

  Object.entries(COLUMN_MAP).forEach(([key, column]) => {
    if (changes[key] !== undefined) {
      params.push(changes[key]);
      sets.push(`${column} = $${params.length}`);
    }
  });

  if (sets.length === 0) return;
  await run(executor).query(`UPDATE screens SET ${sets.join(', ')} WHERE id = $1`, params);
}

// Keeps the stored capacity equal to the real number of seats.
async function refreshCapacity(screenId, executor) {
  await run(executor).query(
    'UPDATE screens SET capacity = (SELECT COUNT(*) FROM seats WHERE screen_id = $1) WHERE id = $1',
    [screenId]
  );
}

// Formats come straight from the database enum, so the form can never offer a bad value.
async function listFormats() {
  const result = await db.query('SELECT unnest(enum_range(NULL::screen_format))::text AS format');
  return result.rows.map((row) => row.format);
}

module.exports = {
  create,
  findOwned,
  listByTheatre,
  countShows,
  countUpcomingShows,
  updateColumns,
  refreshCapacity,
  listFormats,
};