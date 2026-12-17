// Default dynamic-pricing rules (the tables from the project plan).
// Ranges are [min, max): min is included, max is not.

const RULES = [
  // Occupancy-based pricing (percentage of seats taken)
  { type: 'OCCUPANCY', label: 'Occupancy 0-30%',   min: 0,  max: 30,     multiplier: 1.0  },
  { type: 'OCCUPANCY', label: 'Occupancy 30-60%',  min: 30, max: 60,     multiplier: 1.1  },
  { type: 'OCCUPANCY', label: 'Occupancy 60-80%',  min: 60, max: 80,     multiplier: 1.2  },
  { type: 'OCCUPANCY', label: 'Occupancy 80-90%',  min: 80, max: 90,     multiplier: 1.35 },
  { type: 'OCCUPANCY', label: 'Occupancy 90-100%', min: 90, max: 100.01, multiplier: 1.5  }, // 100.01 so 100% is included

  // Day-based pricing (ISO weekday: 1 = Monday ... 7 = Sunday)
  { type: 'DAY_OF_WEEK', label: 'Monday to Thursday', min: 1, max: 5, multiplier: 1.0 },
  { type: 'DAY_OF_WEEK', label: 'Friday',             min: 5, max: 6, multiplier: 1.1 },
  { type: 'DAY_OF_WEEK', label: 'Saturday and Sunday', min: 6, max: 8, multiplier: 1.2 },

  // Show timing (hour of day the show starts, IST)
  { type: 'TIME_OF_DAY', label: 'Before 5 PM',       min: 0,  max: 17, multiplier: 1.0 },
  { type: 'TIME_OF_DAY', label: 'Evening (5 PM on)', min: 17, max: 24, multiplier: 1.1 },

  // Price cap: the final price never exceeds 2x the base price
  { type: 'MAX_MULTIPLIER', label: 'Maximum price cap', min: null, max: null, multiplier: 2.0 },
];

async function seed(client) {
  let inserted = 0;

  for (const rule of RULES) {
    const result = await client.query(
      `INSERT INTO pricing_rules (rule_type, label, range_min, range_max, multiplier)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (rule_type, label) DO NOTHING`,
      [rule.type, rule.label, rule.min, rule.max, rule.multiplier]
    );
    inserted += result.rowCount;
  }

  console.log(`   pricing rules: ${inserted} new (of ${RULES.length})`);
}

module.exports = { seed };