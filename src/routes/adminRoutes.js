// Admin-only endpoints. Only a test endpoint for now; the dashboard comes later.

const express = require('express');
const { authenticate } = require('../middleware/authenticate');
const { authorize } = require('../middleware/authorize');

const router = express.Router();

// Every route in this file requires a logged-in ADMIN.
router.use(authenticate, authorize('ADMIN'));

// GET /api/admin/ping
router.get('/ping', (req, res) => {
  res.json({ status: 'success', message: `Hello admin ${req.user.name}` });
});

module.exports = router;