const express = require('express');
const accountController = require('../controllers/accountController');
const { authenticate } = require('../middleware/authenticate');
const { validateBody } = require('../middleware/validate');
const { updateProfileSchema } = require('../validators/accountValidator');

const router = express.Router();

// PATCH /api/users/me   (edit my own profile)
router.patch('/me', authenticate, validateBody(updateProfileSchema), accountController.updateProfile);

module.exports = router;