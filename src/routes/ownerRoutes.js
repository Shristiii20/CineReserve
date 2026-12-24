// Theatre-owner API. Every route requires a logged-in THEATRE_OWNER, and the services
// additionally check that the theatre/screen/show being touched belongs to THIS owner.

const express = require('express');
const ownerController = require('../controllers/ownerController');
const { authenticate } = require('../middleware/authenticate');
const { authorize, requireVerifiedEmail } = require('../middleware/authorize');
const { validateBody, validateQuery } = require('../middleware/validate');
const {
  createTheatreSchema,
  updateTheatreSchema,
  layoutSchema,
  createScreenSchema,
  updateScreenSchema,
  updateSeatsSchema,
} = require('../validators/ownerValidator');
const {
  createShowSchema,
  rescheduleShowSchema,
  cancelShowSchema,
  scheduleQuerySchema,
} = require('../validators/showValidator');

const router = express.Router();

router.use(authenticate, authorize('THEATRE_OWNER'));

router.get('/cities', ownerController.listCities);

// ----- Theatres -----
router.get('/theatres', ownerController.listTheatres);
// Registering a business needs a verified email address.
router.post('/theatres', requireVerifiedEmail, validateBody(createTheatreSchema), ownerController.createTheatre);
router.get('/theatres/:id', ownerController.getTheatre);
router.patch('/theatres/:id', validateBody(updateTheatreSchema), ownerController.updateTheatre);

// ----- Screens and seats -----
router.post('/theatres/:id/screens', validateBody(createScreenSchema), ownerController.createScreen);
router.get('/screens/:id', ownerController.getScreen);
router.patch('/screens/:id', validateBody(updateScreenSchema), ownerController.updateScreen);
router.put('/screens/:id/layout', validateBody(layoutSchema), ownerController.regenerateLayout);
router.patch('/screens/:id/seats', validateBody(updateSeatsSchema), ownerController.updateSeats);

// ----- Shows -----
router.get('/movies', ownerController.listSchedulableMovies);
router.get('/theatres/:id/schedule', validateQuery(scheduleQuerySchema), ownerController.getSchedule);
router.post('/shows', validateBody(createShowSchema), ownerController.createShow);
router.patch('/shows/:id/reschedule', validateBody(rescheduleShowSchema), ownerController.rescheduleShow);
router.post('/shows/:id/cancel', validateBody(cancelShowSchema), ownerController.cancelShow);

module.exports = router;