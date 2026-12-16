// Health check endpoint. Load balancers, Docker and uptime monitors call this
// to know whether the app (and its database) is alive.

const db = require('../config/database');

async function getHealth(req, res) {
  const startedAt = Date.now();

  try {
    const info = await db.checkConnection();

    return res.status(200).json({
      status: 'ok',
      uptimeSeconds: Math.round(process.uptime()),
      database: {
        connected: true,
        name: info.db,
        serverTime: info.now,
        latencyMs: Date.now() - startedAt,
      },
    });
  } catch (err) {
    console.error('Health check failed:', err.message);

    // 503 = Service Unavailable: the app is up but a dependency is down.
    return res.status(503).json({
      status: 'degraded',
      uptimeSeconds: Math.round(process.uptime()),
      database: { connected: false },
    });
  }
}

module.exports = { getHealth };