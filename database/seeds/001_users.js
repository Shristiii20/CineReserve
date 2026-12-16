// Demo accounts, one per role. DEVELOPMENT ONLY.

const bcrypt = require('bcrypt');

const DEMO_PASSWORD = 'Password@123';
const BCRYPT_ROUNDS = 12;

const DEMO_USERS = [
  { name: 'Admin User',       email: 'admin@cinereserve.test',     role: 'ADMIN' },
  { name: 'Theatre Owner',    email: 'owner@cinereserve.test',     role: 'THEATRE_OWNER' },
  { name: 'Ticket Inspector', email: 'inspector@cinereserve.test', role: 'TICKET_INSPECTOR' },
  { name: 'Demo Customer',    email: 'customer@cinereserve.test',  role: 'CUSTOMER' },
];

async function seed(client) {
  // Hash once and reuse for all demo users (bcrypt is deliberately slow).
  const passwordHash = await bcrypt.hash(DEMO_PASSWORD, BCRYPT_ROUNDS);

  for (const user of DEMO_USERS) {
    await client.query(
      `INSERT INTO users (name, email, password_hash, role, is_email_verified)
       VALUES ($1, $2, $3, $4, TRUE)
       ON CONFLICT (email) DO NOTHING`,
      [user.name, user.email, passwordHash, user.role]
    );
  }

  console.log(`   users: ${DEMO_USERS.length} demo accounts (password for all: ${DEMO_PASSWORD})`);
}

module.exports = { seed };