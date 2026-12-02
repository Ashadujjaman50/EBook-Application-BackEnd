const fs = require('node:fs');
const path = require('node:path');
require('dotenv').config({ path: path.resolve(__dirname, '..', '.env') });

const { createPool } = require('./pool');

/**
 * Apply schema.sql idempotently against PostgreSQL.
 * @param {import('pg').Pool} [existingPool]
 */
async function runMigrations(existingPool) {
  const pool = existingPool || createPool();
  const schemaPath = path.join(__dirname, 'schema.sql');
  const sql = fs.readFileSync(schemaPath, 'utf8');
  try {
    await pool.query(sql);
  } finally {
    if (!existingPool) {
      await pool.end();
    }
  }
}

if (require.main === module) {
  runMigrations()
    .then(() => {
      console.log('AKHOR PostgreSQL schema migrated successfully.');
    })
    .catch((err) => {
      console.error('Migration failed:', err.message);
      process.exit(1);
    });
}

module.exports = { runMigrations };
