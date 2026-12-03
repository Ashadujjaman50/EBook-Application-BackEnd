const pg = require('pg');

// Ensure PostgreSQL BIGINT (INT8, OID 20) timestamps & versions serialize as JS numbers
pg.types.setTypeParser(20, (val) => (val === null ? null : Number(val)));

/**
 * Create a configured pg.Pool using DATABASE_URL.
 * @param {string} [connectionString]
 * @returns {pg.Pool}
 */
function createPool(connectionString = process.env.DATABASE_URL) {
  if (!connectionString) {
    throw new Error('Missing required environment variable: DATABASE_URL');
  }
  const pool = new pg.Pool({
    connectionString,
    max: 10,
    idleTimeoutMillis: 20_000,
    connectionTimeoutMillis: 25_000,
    keepAlive: true,
  });
  pool.on('error', (err) => {
    console.warn('PostgreSQL pool idle client error:', err.message);
  });
  return pool;
}

/**
 * Run a callback inside an explicit PostgreSQL transaction (BEGIN / COMMIT / ROLLBACK).
 * @template T
 * @param {pg.Pool} pool
 * @param {(client: pg.PoolClient) => Promise<T>} fn
 * @returns {Promise<T>}
 */
async function withTransaction(pool, fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

module.exports = {
  createPool,
  withTransaction,
};
