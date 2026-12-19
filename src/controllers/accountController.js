// HTTP layer for email verification, password flows and profile.

const accountService = require('../services/accountService');
const { setSessionCookies } = require('../utils/cookies');

// POST /api/auth/resend-verification
async function resendVerification(req, res) {
  await accountService.resendVerification(req.user);
  res.status(200).json({ status: 'success', message: 'Verification email sent. Check your inbox.' });
}

// POST /api/auth/forgot-password
function forgotPassword(req, res) {
  // Do the work in the background and answer right away with the same message every time.
  accountService.requestPasswordReset(req.body.email).catch((err) => {
    console.error('Password reset request failed:', err.message);
  });

  res.status(200).json({
    status: 'success',
    message: 'If an account exists for that email, a reset link is on its way.',
  });
}

// POST /api/auth/reset-password
async function resetPassword(req, res) {
  await accountService.resetPassword(req.body);
  res.status(200).json({ status: 'success', message: 'Password updated. You can now log in.' });
}

// POST /api/auth/change-password
async function changePassword(req, res) {
  const session = await accountService.changePassword(req.user.id, req.body);
  setSessionCookies(res, session); // this device gets a brand-new session
  res.status(200).json({
    status: 'success',
    message: 'Password updated. Your other devices were signed out.',
    data: { user: session.user },
  });
}

// PATCH /api/users/me
async function updateProfile(req, res) {
  const user = await accountService.updateProfile(req.user.id, req.body);
  res.status(200).json({ status: 'success', data: { user } });
}

// GET /verify-email?token=...   (renders a page; this is the link in the email)
async function verifyEmailPage(req, res) {
  const token = typeof req.query.token === 'string' ? req.query.token : '';
  res.set('Cache-Control', 'no-store');

  try {
    await accountService.verifyEmail(token);
    return res.render('auth/verify-result', {
      title: 'Email verified | CineReserve',
      success: true,
      message: 'Your email has been verified. You can now book tickets.',
    });
  } catch (err) {
    if (err.isOperational) {
      return res.status(err.statusCode).render('auth/verify-result', {
        title: 'Verification failed | CineReserve',
        success: false,
        message: err.message,
      });
    }
    throw err; // a real bug or database failure goes to the central error handler
  }
}

module.exports = {
  resendVerification,
  forgotPassword,
  resetPassword,
  changePassword,
  updateProfile,
  verifyEmailPage,
};