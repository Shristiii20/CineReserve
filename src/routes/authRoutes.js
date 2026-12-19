const express = require('express');
const authController = require('../controllers/authController');
const accountController = require('../controllers/accountController');
const { authenticate } = require('../middleware/authenticate');
const { validateBody } = require('../middleware/validate');
const limiters = require('../middleware/rateLimiter');
const { registerSchema, loginSchema } = require('../validators/authValidator');
const {
  forgotPasswordSchema,
  resetPasswordSchema,
  changePasswordSchema,
} = require('../validators/accountValidator');

const router = express.Router();

// Limiters run FIRST so abusive traffic is rejected before any validation or DB work.

// ----- Sessions -----
router.post('/register', limiters.registerLimiter, validateBody(registerSchema), authController.register);
router.post('/login', limiters.loginLimiter, validateBody(loginSchema), authController.login);
router.post('/refresh', limiters.refreshLimiter, authController.refresh);
router.post('/logout', authController.logout);
router.post('/logout-all', authenticate, authController.logoutAll);
router.get('/me', authenticate, authController.me);

// ----- Email verification -----
router.post(
  '/resend-verification',
  authenticate,
  limiters.resendVerificationLimiter,
  accountController.resendVerification
);

// ----- Password flows -----
router.post(
  '/forgot-password',
  limiters.forgotPasswordLimiter,
  validateBody(forgotPasswordSchema),
  accountController.forgotPassword
);
router.post(
  '/reset-password',
  limiters.resetPasswordLimiter,
  validateBody(resetPasswordSchema),
  accountController.resetPassword
);
router.post(
  '/change-password',
  authenticate,
  limiters.changePasswordLimiter,
  validateBody(changePasswordSchema),
  accountController.changePassword
);

module.exports = router;