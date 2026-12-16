// Lookup data: genres, languages, cities, seat categories.

const GENRES = [
  'Action', 'Adventure', 'Animation', 'Comedy', 'Crime', 'Drama',
  'Fantasy', 'Horror', 'Mystery', 'Romance', 'Sci-Fi', 'Thriller',
];

const LANGUAGES = [
  'Hindi', 'English', 'Tamil', 'Telugu', 'Malayalam', 'Kannada', 'Bengali', 'Punjabi',
];

const CITIES = [
  { name: 'Lucknow',   state: 'Uttar Pradesh' },
  { name: 'Delhi',     state: 'Delhi' },
  { name: 'Mumbai',    state: 'Maharashtra' },
  { name: 'Bengaluru', state: 'Karnataka' },
  { name: 'Hyderabad', state: 'Telangana' },
  { name: 'Una',       state: 'Himachal Pradesh' },
];

// Prices in integer paise (Rs 150 = 15000 paise). Example prices for testing.
const SEAT_CATEGORIES = [
  { name: 'Classic',   basePricePaise: 15000 },
  { name: 'Premium',   basePricePaise: 25000 },
  { name: 'Executive', basePricePaise: 35000 },
  { name: 'Recliner',  basePricePaise: 50000 },
];

async function seed(client) {
  // unnest() turns a JS array into rows, so each table needs only ONE query.
  await client.query(
    'INSERT INTO genres (name) SELECT unnest($1::text[]) ON CONFLICT (name) DO NOTHING',
    [GENRES]
  );

  await client.query(
    'INSERT INTO languages (name) SELECT unnest($1::text[]) ON CONFLICT (name) DO NOTHING',
    [LANGUAGES]
  );

  await client.query(
    `INSERT INTO cities (name, state)
     SELECT * FROM unnest($1::text[], $2::text[])
     ON CONFLICT (name, state) DO NOTHING`,
    [CITIES.map((c) => c.name), CITIES.map((c) => c.state)]
  );

  await client.query(
    `INSERT INTO seat_categories (name, base_price_paise)
     SELECT * FROM unnest($1::text[], $2::int[])
     ON CONFLICT (name) DO NOTHING`,
    [SEAT_CATEGORIES.map((c) => c.name), SEAT_CATEGORIES.map((c) => c.basePricePaise)]
  );

  console.log(
    `   reference data: ${GENRES.length} genres, ${LANGUAGES.length} languages, ` +
      `${CITIES.length} cities, ${SEAT_CATEGORIES.length} seat categories`
  );
}

module.exports = { seed };