const express = require('express');

function createHealthRouter(pool) {
  const router = express.Router();

  router.get('/', (_req, res) => {
    res.json({
      service: 'akhor-backend',
      status: 'ok',
      health: '/health',
    });
  });

  router.get('/health', async (_req, res) => {
    try {
      const result = await pool.query('SELECT NOW() AS db_time');
      return res.json({
        status: 'ok',
        database: 'postgresql',
        serverTime: Date.now(),
        dbTime: result.rows[0]?.db_time || null,
      });
    } catch (err) {
      return res.status(503).json({
        status: 'degraded',
        error: 'DATABASE_UNAVAILABLE',
        message: err.message,
      });
    }
  });

  return router;
}

module.exports = { createHealthRouter };
