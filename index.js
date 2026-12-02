const path = require('node:path');
require('dotenv').config({ path: path.resolve(__dirname, '.env') });

const { createPool } = require('./db/pool');
const { runMigrations } = require('./db/migrate');
const { createApp } = require('./app');

async function startServer() {
  const pool = createPool();
  await runMigrations(pool);

  const app = createApp({ pool });
  const port = Number(process.env.PORT || 4000);
  const host = process.env.HOST || '0.0.0.0';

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

if (require.main === module) {
  startServer().catch((err) => {
    console.error('Failed to start AKHOR Backend:', err.message);
    process.exit(1);
  });
}

module.exports = { startServer };
