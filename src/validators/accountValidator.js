// Input rules for the account endpoints.

const { z } = require('zod');
const { asString, nameField, emailField, newPasswordField } = require('./authValidator');

const forgotPasswordSchema = z.object({
  email: emailField,
});

const resetPasswordSchema = z.object({
  token: asString(z.string().trim().min(1, 'Reset token is missing.').max(200, 'Invalid reset token.')),
  password: newPasswordField,
});

const changePasswordSchema = z.object({
  currentPassword: asString(
    z.string().min(1, 'Current password is required.').max(72, 'Password must be at most 72 characters.')
  ),
  newPassword: newPasswordField,
});

// Optional phone: empty string means "remove my number" and is stored as NULL.
const phoneField = z.preprocess(
  (value) => (value == null ? '' : value),
  z
    .string()
    .trim()
    .regex(/^(\+?[0-9]{10,15})?$/, 'Enter a valid phone number (10 to 15 digits).')
    .transform((value) => (value === '' ? null : value))
);

// Only name and phone are accepted. Email and role are NOT editable here, and because
// zod strips unknown fields, sending them is harmless.
const updateProfileSchema = z.object({
  name: nameField,
  phone: phoneField,
});

module.exports = {
  forgotPasswordSchema,
  resetPasswordSchema,
  changePasswordSchema,
  updateProfileSchema,
};