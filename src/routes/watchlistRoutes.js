const express = require('express');
const watchlistController = require('../controllers/watchlistController');
const { authenticate } = require('../middleware/authenticate');

const router = express.Router();

// Everything here needs a logged-in user.
router.use(authenticate);

router.get('/', watchlistController.list);
router.post('/:movieId', watchlistController.add);
router.delete('/:movieId', watchlistController.remove);

module.exports = router;