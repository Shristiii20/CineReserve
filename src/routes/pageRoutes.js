// Routes that render EJS pages. Movie, booking and admin pages will join later.

const express = require('express');

const router = express.Router();

// GET /
router.get('/', (req, res) => {
  res.render('home', { title: 'CineReserve | Book Your Seat' });
});

module.exports = router;