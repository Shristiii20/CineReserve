// Read-only numbers for the admin dashboard.

const db = require('../config/database');

async function getAdminOverview() {
  const result = await db.query(
    `SELECT
       (SELECT COUNT(*) FROM movies   WHERE status = 'NOW_SHOWING')       AS now_showing,
       (SELECT COUNT(*) FROM movies   WHERE status = 'UPCOMING')          AS upcoming,
       (SELECT COUNT(*) FROM movies   WHERE status = 'ARCHIVED')          AS archived,
       (SELECT COUNT(*) FROM theatres WHERE approval_status = 'PENDING')  AS pending_theatres,
       (SELECT COUNT(*) FROM theatres WHERE approval_status = 'APPROVED') AS approved_theatres,
       (SELECT COUNT(*) FROM users)                                       AS users`
  );

  // COUNT(*) is a bigint, which pg returns as a string, so convert every value.
  const row = result.rows[0];
  return {
    movies: {
      nowShowing: Number(row.now_showing),
      upcoming: Number(row.upcoming),
      archived: Number(row.archived),
    },
    theatres: {
      pending: Number(row.pending_theatres),
      approved: Number(row.approved_theatres),
    },
    users: Number(row.users),
  };
}

module.exports = { getAdminOverview };