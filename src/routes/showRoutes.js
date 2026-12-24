const express = require('express');
const reservationController = require('../controllers/reservationController');
const { authenticate } = require('../middleware/authenticate');
const { requireVerifiedEmail } = require('../middleware/authorize');
const { validateBody } = require('../middleware/validate');
const { createHoldSchema } = require('../validators/holdValidator');

const router = express.Router();

// Public: anyone can look at a seat map. (If you ARE logged in, your own held seats are marked.)
router.get('/:id/seats', reservationController.getSeatMap);

// Reserving seats needs a logged-in customer with a verified email.
router.post(
  '/:id/holds',
  authenticate,
  requireVerifiedEmail,
  validateBody(createHoldSchema),
  reservationController.createHold
);

module.exports = router;