// Admin-only API. Every route here requires a logged-in ADMIN.

const express = require('express');
const adminController = require('../controllers/adminController');
const { authenticate } = require('../middleware/authenticate');
const { authorize } = require('../middleware/authorize');
const { validateBody, validateQuery } = require('../middleware/validate');
const { uploadPoster } = require('../middleware/upload');
const {
  adminListMoviesSchema,
  createMovieSchema,
  updateMovieSchema,
  adminListTheatresSchema,
  rejectTheatreSchema,
  auditQuerySchema,
} = require('../validators/adminValidator');

const router = express.Router();

// One line protects the whole file: not logged in -> 401, logged in but not ADMIN -> 403.
router.use(authenticate, authorize('ADMIN'));

router.get('/ping', (req, res) => {
  res.json({ status: 'success', message: `Hello admin ${req.user.name}` });
});

router.get('/overview', adminController.getOverview);

// ----- Movies -----
router.get('/movies', validateQuery(adminListMoviesSchema), adminController.listMovies);
router.post('/movies', validateBody(createMovieSchema), adminController.createMovie);
router.patch('/movies/:id', validateBody(updateMovieSchema), adminController.updateMovie);
router.post('/movies/:id/poster', uploadPoster, adminController.uploadPoster);

// ----- Theatres -----
router.get('/theatres', validateQuery(adminListTheatresSchema), adminController.listTheatres);
router.patch('/theatres/:id/approve', adminController.approveTheatre);
router.patch('/theatres/:id/reject', validateBody(rejectTheatreSchema), adminController.rejectTheatre);

// ----- Audit log -----
router.get('/audit-logs', validateQuery(auditQuerySchema), adminController.listAuditLogs);

module.exports = router;