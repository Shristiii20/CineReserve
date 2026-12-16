// Demo theatres, screens and generated seat layouts.

// How seat categories are spread across rows (row index 0 = closest to the screen).
const CATEGORY_PLANS = {
  // First 40% Classic, next 30% Premium, last 30% Executive.
  standard: (rowIndex, totalRows) =>
    rowIndex < Math.ceil(totalRows * 0.4) ? 'Classic'
      : rowIndex < Math.ceil(totalRows * 0.7) ? 'Premium'
      : 'Executive',
  // Premium screen: first half Executive, back half Recliner.
  premium: (rowIndex, totalRows) =>
    rowIndex < Math.ceil(totalRows * 0.5) ? 'Executive' : 'Recliner',
};

const THEATRES = [
  {
    name: 'CineReserve Multiplex',
    city: 'Lucknow', state: 'Uttar Pradesh',
    address: 'Gomti Nagar, Lucknow',
    amenities: ['Parking', 'Food Court', 'Wheelchair Access', 'Dolby Audio'],
    approval: 'APPROVED',
    screens: [
      { name: 'Screen 1', format: 'IMAX',         rows: 12, perRow: 20, plan: 'standard', cleaning: 20 }, // 240
      { name: 'Screen 2', format: '3D',           rows: 12, perRow: 15, plan: 'standard', cleaning: 20 }, // 180
      { name: 'Screen 3', format: '2D',           rows: 10, perRow: 12, plan: 'standard', cleaning: 15 }, // 120
      { name: 'Screen 4', format: 'DOLBY_CINEMA', rows: 8,  perRow: 10, plan: 'premium',  cleaning: 25 }, // 80
    ],
  },
  {
    name: 'CineReserve Grand',
    city: 'Delhi', state: 'Delhi',
    address: 'Connaught Place, New Delhi',
    amenities: ['Parking', 'Food Court'],
    approval: 'APPROVED',
    screens: [
      { name: 'Screen 1', format: '2D', rows: 6, perRow: 10, plan: 'standard', cleaning: 15 }, // 60
    ],
  },
  {
    // Left PENDING on purpose so we can test the admin approval flow later.
    name: 'CineReserve Una Plaza',
    city: 'Una', state: 'Himachal Pradesh',
    address: 'Main Market, Una',
    amenities: ['Parking'],
    approval: 'PENDING',
    screens: [],
  },
];

/**
 * Generates a rows x perRow grid with a centre aisle and inserts it with ONE query
 * (240 separate INSERTs would be 240 network round trips).
 */
async function insertSeats(client, screenId, screen, categoryIds) {
  const rowLabels = [];
  const seatNumbers = [];
  const gridColumns = [];
  const categoryIdList = [];
  const accessible = [];

  const aisleAfter = Math.floor(screen.perRow / 2); // aisle in the middle of each row
  const plan = CATEGORY_PLANS[screen.plan];

  for (let r = 0; r < screen.rows; r += 1) {
    const rowLabel = String.fromCharCode(65 + r); // 0 -> 'A', 1 -> 'B' ...
    const categoryId = categoryIds.get(plan(r, screen.rows));

    for (let n = 1; n <= screen.perRow; n += 1) {
      rowLabels.push(rowLabel);
      seatNumbers.push(n);
      gridColumns.push(n > aisleAfter ? n + 1 : n); // skip one grid column for the aisle
      categoryIdList.push(categoryId);
      accessible.push(r === 0 && n <= 2);           // first two seats of row A are accessible
    }
  }

  await client.query(
    `INSERT INTO seats (screen_id, row_label, seat_number, grid_column, category_id, is_accessible)
     SELECT $1::bigint, t.*
     FROM unnest($2::text[], $3::int[], $4::int[], $5::int[], $6::bool[]) AS t
     ON CONFLICT (screen_id, row_label, seat_number) DO NOTHING`,
    [screenId, rowLabels, seatNumbers, gridColumns, categoryIdList, accessible]
  );

  // Keep the denormalised capacity column in sync with the real seat count.
  await client.query(
    `UPDATE screens
     SET capacity = (SELECT COUNT(*) FROM seats WHERE screen_id = $1)
     WHERE id = $1`,
    [screenId]
  );
}

async function seed(client) {
  const owner = await client.query(
    "SELECT id FROM users WHERE email = 'owner@cinereserve.test'"
  );
  if (owner.rowCount === 0) {
    throw new Error('Demo theatre owner not found. Seeds must run in order (001_users first).');
  }
  const ownerId = owner.rows[0].id;

  const categories = await client.query('SELECT id, name FROM seat_categories');
  const categoryIds = new Map(categories.rows.map((row) => [row.name, row.id]));

  for (const theatre of THEATRES) {
    const city = await client.query('SELECT id FROM cities WHERE name = $1 AND state = $2', [
      theatre.city,
      theatre.state,
    ]);

    // DO UPDATE (instead of DO NOTHING) so RETURNING gives us the id even on a re-run.
    const theatreResult = await client.query(
      `INSERT INTO theatres (owner_id, city_id, name, address, amenities, approval_status)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (city_id, name) DO UPDATE SET address = EXCLUDED.address
       RETURNING id`,
      [ownerId, city.rows[0].id, theatre.name, theatre.address, theatre.amenities, theatre.approval]
    );
    const theatreId = theatreResult.rows[0].id;

    for (const screen of theatre.screens) {
      const screenResult = await client.query(
        `INSERT INTO screens (theatre_id, name, format, cleaning_minutes)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (theatre_id, name) DO UPDATE SET format = EXCLUDED.format
         RETURNING id`,
        [theatreId, screen.name, screen.format, screen.cleaning]
      );

      await insertSeats(client, screenResult.rows[0].id, screen, categoryIds);
      console.log(
        `   ${theatre.name} / ${screen.name} (${screen.format}): ${screen.rows * screen.perRow} seats`
      );
    }

    if (theatre.screens.length === 0) {
      console.log(`   ${theatre.name}: no screens yet (${theatre.approval})`);
    }
  }
}

module.exports = { seed };