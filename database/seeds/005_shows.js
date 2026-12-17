// Demo shows for the next 3 days + the seat inventory for each show.
//
// Times are written in IST (Asia/Kolkata) and stored as TIMESTAMPTZ.
// The same 9 daily slots repeat for days +1, +2 and +3 from today.

const INTERVAL_MINUTES = 15;
const DAYS_AHEAD = [1, 2, 3];

const DAILY_SLOTS = [
  // CineReserve Multiplex
  { theatre: 'CineReserve Multiplex', screen: 'Screen 1', time: '10:00', movie: 'Neon Horizon',      language: 'English' },
  { theatre: 'CineReserve Multiplex', screen: 'Screen 1', time: '14:00', movie: 'Shadow Protocol',   language: 'English' },
  { theatre: 'CineReserve Multiplex', screen: 'Screen 2', time: '11:00', movie: 'Pixel Paws',        language: 'English' },
  { theatre: 'CineReserve Multiplex', screen: 'Screen 2', time: '17:00', movie: 'Chai & Chaos',      language: 'Hindi'   },
  { theatre: 'CineReserve Multiplex', screen: 'Screen 3', time: '10:30', movie: 'The Last Monsoon',  language: 'Hindi'   },
  { theatre: 'CineReserve Multiplex', screen: 'Screen 3', time: '19:00', movie: 'Haveli of Whispers', language: 'Hindi'  },
  { theatre: 'CineReserve Multiplex', screen: 'Screen 4', time: '18:00', movie: 'Neon Horizon',      language: 'Hindi'   },
  // CineReserve Grand
  { theatre: 'CineReserve Grand',     screen: 'Screen 1', time: '13:00', movie: 'The Last Monsoon',  language: 'Hindi'   },
  { theatre: 'CineReserve Grand',     screen: 'Screen 1', time: '18:00', movie: 'Chai & Chaos',      language: 'Hindi'   },
];

async function seed(client) {
  let showsCreated = 0;

  for (const day of DAYS_AHEAD) {
    for (const slot of DAILY_SLOTS) {
      // `slot` computes the start instant: today's date in IST + N days + clock time, as IST.
      // end_time      = start + movie duration + interval
      // blocked_until = end_time + the screen's cleaning time
      //
      // ON CONFLICT DO NOTHING (no target) also covers the exclusion constraint, so
      // re-running the seed on the same day silently skips shows that already exist.
      const result = await client.query(
        `WITH slot AS (
           SELECT (((NOW() AT TIME ZONE 'Asia/Kolkata')::date + $1::int + $2::time)
                   AT TIME ZONE 'Asia/Kolkata') AS start_ts
         )
         INSERT INTO shows
           (movie_id, screen_id, language_id, start_time, end_time, blocked_until, interval_minutes)
         SELECT m.id, sc.id, l.id,
                slot.start_ts,
                slot.start_ts + (m.duration_minutes + $7::int) * INTERVAL '1 minute',
                slot.start_ts + (m.duration_minutes + $7::int + sc.cleaning_minutes) * INTERVAL '1 minute',
                $7::int
         FROM slot
         JOIN movies    m  ON m.title = $3
         JOIN languages l  ON l.name  = $4
         JOIN theatres  t  ON t.name  = $6
         JOIN screens   sc ON sc.theatre_id = t.id AND sc.name = $5
         ON CONFLICT DO NOTHING`,
        [day, slot.time, slot.movie, slot.language, slot.screen, slot.theatre, INTERVAL_MINUTES]
      );
      showsCreated += result.rowCount;
    }
  }

  // Generate the seat inventory for every scheduled show that doesn't have it yet.
  // The price is copied from the seat category; disabled seats start as BLOCKED.
  const inventory = await client.query(
    `INSERT INTO show_seats (show_id, seat_id, price_paise, status)
     SELECT sh.id,
            st.id,
            c.base_price_paise,
            CASE WHEN st.is_active THEN 'AVAILABLE'::show_seat_status
                 ELSE 'BLOCKED'::show_seat_status END
     FROM shows sh
     JOIN seats st           ON st.screen_id = sh.screen_id
     JOIN seat_categories c  ON c.id = st.category_id
     WHERE sh.status = 'SCHEDULED'
     ON CONFLICT (show_id, seat_id) DO NOTHING`
  );

  console.log(`   shows: ${showsCreated} new shows, show_seats: ${inventory.rowCount} new seat rows`);
}

module.exports = { seed };