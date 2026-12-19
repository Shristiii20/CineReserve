// Business rules for showtimes. Creating/scheduling shows comes in Step 4C.

const AppError = require('../utils/AppError');
const movieRepository = require('../repositories/movieRepository');
const showRepository = require('../repositories/showRepository');

function toShow(row) {
  return {
    id: row.id,
    startTime: row.start_time,
    endTime: row.end_time,
    screen: row.screen_name,
    format: row.format,
    language: row.language,
    // COUNT() and MIN() come back as strings from pg, so convert them.
    availableSeats: Number(row.available_seats),
    totalSeats: Number(row.total_seats),
    minPricePaise: row.min_price_paise === null ? null : Number(row.min_price_paise),
  };
}

async function getShowtimes(movieId, { city, date, format, language } = {}) {
  if (!(await movieRepository.exists(movieId))) {
    throw new AppError('Movie not found.', 404);
  }

  const availableDates = await showRepository.findAvailableDates(movieId, { city, format, language });

  // No date requested? Use the first day that actually has shows.
  const selectedDate = date || availableDates[0] || null;
  const rows = selectedDate
    ? await showRepository.findShowtimes(movieId, { city, date: selectedDate, format, language })
    : [];

  // Group the flat rows by theatre (a Map keeps the SQL ordering).
  const theatres = new Map();
  for (const row of rows) {
    if (!theatres.has(row.theatre_id)) {
      theatres.set(row.theatre_id, {
        id: row.theatre_id,
        name: row.theatre_name,
        address: row.address,
        city: row.city,
        amenities: row.amenities,
        shows: [],
      });
    }
    theatres.get(row.theatre_id).shows.push(toShow(row));
  }

  return { date: selectedDate, availableDates, theatres: [...theatres.values()] };
}

module.exports = { getShowtimes };