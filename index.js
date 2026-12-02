const path = require('node:path');
require('dotenv').config({ path: path.resolve(__dirname, '.env') });

const { createPool } = require('./db/pool');
const { runMigrations } = require('./db/migrate');
const { createApp } = require('./app');

async function startServer() {
  // On Prisma Compute the database and port arrive through the service
  // declaration, never from environment variables.
  const service = require('./service.mjs').default;
  const { db } = service.load();

  const pool = createPool(db.url);
  await runMigrations(pool);

  const app = createApp({ pool });
  const port = service.port();
  const host = '0.0.0.0';

  const server = app.listen(port, host, () => {
    console.log(`AKHOR Backend listening on http://${host}:${port}`);
  });

  const shutdown = async () => {
    server.close(async () => {
      await pool.end().catch(() => {});
      process.exit(0);
    });
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  return { server, pool, app };
}

// Start when run directly (`node index.js`) and when the built entry is
// imported by the runtime, where `require.main` is null.
if (require.main === module || require.main == null) {
  startServer().catch((err) => {
    console.error('Failed to start AKHOR Backend:', err.message);
    process.exit(1);
  });
}

module.exports = { startServer };
