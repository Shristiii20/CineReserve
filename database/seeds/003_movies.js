// Demo movies. All titles, people and plots are fictional.

const MOVIES = [
  {
    title: 'Neon Horizon',
    description: 'A rogue navigator races across a flooded megacity to stop a blackout that could erase its memory.',
    duration: 148, release: '2026-12-05', cert: 'UA', status: 'NOW_SHOWING',
    genres: ['Sci-Fi', 'Thriller'], languages: ['English', 'Hindi'],
    cast: [{ name: 'Aarav Mehta', role: 'Director' }, { name: 'Ritika Sen', role: 'Actor' }],
  },
  {
    title: 'The Last Monsoon',
    description: 'Two strangers on the final train before the rains cross paths with a decision neither can undo.',
    duration: 132, release: '2026-11-28', cert: 'U', status: 'NOW_SHOWING',
    genres: ['Drama', 'Romance'], languages: ['Hindi'],
    cast: [{ name: 'Kavya Iyer', role: 'Director' }, { name: 'Dev Malhotra', role: 'Actor' }],
  },
  {
    title: 'Chai & Chaos',
    description: 'A tea-stall owner accidentally becomes the manager of a wedding that keeps falling apart.',
    duration: 118, release: '2026-12-12', cert: 'U', status: 'NOW_SHOWING',
    genres: ['Comedy'], languages: ['Hindi'],
    cast: [{ name: 'Nikhil Rao', role: 'Director' }, { name: 'Sana Qureshi', role: 'Actor' }],
  },
  {
    title: 'Shadow Protocol',
    description: 'A retired agent has 48 hours to find the leak inside the unit that trained her.',
    duration: 155, release: '2026-12-12', cert: 'UA', status: 'NOW_SHOWING',
    genres: ['Action', 'Thriller'], languages: ['English', 'Hindi', 'Tamil'],
    cast: [{ name: 'Vikram Rathore', role: 'Director' }, { name: 'Meera Nambiar', role: 'Actor' }],
  },
  {
    title: 'Haveli of Whispers',
    description: 'A family inherits an old haveli where every night a different room starts to talk.',
    duration: 125, release: '2026-11-21', cert: 'A', status: 'NOW_SHOWING',
    genres: ['Horror', 'Mystery'], languages: ['Hindi', 'Telugu'],
    cast: [{ name: 'Tara Bhatt', role: 'Director' }, { name: 'Rohan Das', role: 'Actor' }],
  },
  {
    title: 'Pixel Paws',
    description: 'A clumsy robot puppy and a shy kid enter a city-wide video game to rescue their neighbourhood.',
    duration: 98, release: '2026-12-04', cert: 'U', status: 'NOW_SHOWING',
    genres: ['Animation', 'Comedy', 'Adventure'], languages: ['English', 'Hindi'],
    cast: [{ name: 'Lena Fischer', role: 'Director' }],
  },
  {
    title: 'Orbit Zero',
    description: 'The crew of a failing space station discovers the signal they were sent to silence is a call for help.',
    duration: 140, release: '2027-01-15', cert: 'UA', status: 'UPCOMING',
    genres: ['Sci-Fi', 'Adventure'], languages: ['English', 'Hindi', 'Telugu'],
    cast: [{ name: 'Arjun Kapoor Singh', role: 'Director' }],
  },
  {
    title: 'Desert Rose',
    description: 'A young detective in a border town untangles a smuggling ring hidden inside a travelling fair.',
    duration: 143, release: '2026-08-15', cert: 'UA', status: 'ARCHIVED',
    genres: ['Drama', 'Crime'], languages: ['Hindi', 'Punjabi'],
    cast: [{ name: 'Harleen Gill', role: 'Director' }],
  },
];

async function seed(client) {
  for (const movie of MOVIES) {
    await client.query(
      `INSERT INTO movies
         (title, description, duration_minutes, release_date, certification, status, cast_crew)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)
       ON CONFLICT (title, release_date) DO NOTHING`,
      [movie.title, movie.description, movie.duration, movie.release, movie.cert, movie.status, JSON.stringify(movie.cast)]
    );

    // Link by NAME so we never hard-code generated ids.
    await client.query(
      `INSERT INTO movie_genres (movie_id, genre_id)
       SELECT m.id, g.id
       FROM movies m
       JOIN genres g ON g.name = ANY($3::text[])
       WHERE m.title = $1 AND m.release_date = $2
       ON CONFLICT DO NOTHING`,
      [movie.title, movie.release, movie.genres]
    );

    await client.query(
      `INSERT INTO movie_languages (movie_id, language_id)
       SELECT m.id, l.id
       FROM movies m
       JOIN languages l ON l.name = ANY($3::text[])
       WHERE m.title = $1 AND m.release_date = $2
       ON CONFLICT DO NOTHING`,
      [movie.title, movie.release, movie.languages]
    );
  }

  console.log(`   movies: ${MOVIES.length} movies with genres and languages`);
}

module.exports = { seed };