const express = require('express');
const reservationController = require('../controllers/reservationController');
const { authenticate } = require('../middleware/authenticate');

const router = express.Router();

// You can only see and release your own holds (the service answers 404 for anyone else's).
router.use(authenticate);

router.get('/:id', reservationController.getHold);
router.delete('/:id', reservationController.releaseHold);

module.exports = router;