const express = require('express');
const config = require('../config/environment');
const bookingController = require('../controllers/bookingController');
const { authenticate } = require('../middleware/authenticate');
const { requireVerifiedEmail } = require('../middleware/authorize');
const { validateBody } = require('../middleware/validate');
const { createBookingSchema } = require('../validators/bookingValidator');

const router = express.Router();

// Everything here belongs to the logged-in customer.
router.use(authenticate);

router.get('/', bookingController.listBookings);
router.post('/', requireVerifiedEmail, validateBody(createBookingSchema), bookingController.createBooking);
router.get('/:reference', bookingController.getBooking);

// Test payment: exists only outside production. The real gateway arrives in V2 and calls the
// same bookingService.confirmBooking().
if (!config.isProduction) {
  router.post('/:reference/simulate-payment', bookingController.simulatePayment);
}

module.exports = router;