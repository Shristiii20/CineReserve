// SQL for reading shows (showtimes). Scheduling (creating shows) comes in Step 4C.
//
// Rules for what customers may see: the show is SCHEDULED, hasn't started, its theatre is
// APPROVED and active, and its screen is active.

const db = require('../config/database');

const SHOW_JOINS = `
  FROM shows s
  JOIN screens sc   ON sc.id = s.screen_id
  JOIN theatres t   ON t.id = sc.theatre_id
  JOIN cities c     ON c.id = t.city_id
  JOIN languages l  ON l.id = s.language_id`;

function buildConditions(movieId, { city, format, language }) {
  const params = [movieId];
  const add = (value) => {
    params.push(value);
    return `$${params.length}`;
  };

  const conditions = [
    's.movie_id = $1',
    "s.status = 'SCHEDULED'",
    's.start_time > NOW()',
    "t.approval_status = 'APPROVED'",
    't.is_active',
    'sc.is_active',
  ];

  if (city) conditions.push(`lower(c.name) = lower(${add(city)})`);
  if (format) conditions.push(`sc.format = ${add(format)}::screen_format`);
  if (language) conditions.push(`lower(l.name) = lower(${add(language)})`);

  return { conditions, params, add };
}

// Days (in Indian time) that have at least one bookable show, for the date chips.
async function findAvailableDates(movieId, filters) {
  const { conditions, params } = buildConditions(movieId, filters);

  const result = await db.query(
    `SELECT DISTINCT to_char((s.start_time AT TIME ZONE 'Asia/Kolkata')::date, 'YYYY-MM-DD') AS day
     ${SHOW_JOINS}
     WHERE ${conditions.join(' AND ')}
     ORDER BY day
     LIMIT 14`,
    params
  );
  return result.rows.map((row) => row.day);
}

async function findShowtimes(movieId, { city, date, format, language }) {
  const { conditions, params, add } = buildConditions(movieId, { city, format, language });
  conditions.push(`(s.start_time AT TIME ZONE 'Asia/Kolkata')::date = ${add(date)}::date`);

  // One query returns every show with its seat counts and cheapest price.
  const result = await db.query(
    `SELECT s.id, s.start_time, s.end_time,
            sc.name AS screen_name, sc.format,
            l.name AS language,
            t.id AS theatre_id, t.name AS theatre_name, t.address, t.amenities,
            c.name AS city,
            COUNT(ss.id) FILTER (WHERE ss.status = 'AVAILABLE')  AS available_seats,
            COUNT(ss.id) FILTER (WHERE ss.status <> 'BLOCKED')   AS total_seats,
            MIN(ss.price_paise) FILTER (WHERE ss.status = 'AVAILABLE') AS min_price_paise
     ${SHOW_JOINS}
     LEFT JOIN show_seats ss ON ss.show_id = s.id
     WHERE ${conditions.join(' AND ')}
     GROUP BY s.id, sc.id, l.id, t.id, c.id
     ORDER BY t.name, s.start_time`,
    params
  );

  return result.rows;
}

module.exports = { findAvailableDates, findShowtimes };