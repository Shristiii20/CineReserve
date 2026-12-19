// Input rules for auth endpoints, written with zod.
// zod strips unknown fields by default, so a client sending { "role": "ADMIN" } is ignored.

const { z } = require('zod');

// Treat a missing field the same as an empty one, so users get a friendly message
// instead of zod's technical "expected string, received undefined".
const asString = (schema) => z.preprocess((value) => (value == null ? '' : value), schema);

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const nameField = asString(
  z
    .string()
    .trim()
    .min(2, 'Name must be at least 2 characters.')
    .max(100, 'Name must be at most 100 characters.')
);

const emailField = asString(
  z
    .string()
    .trim()
    .toLowerCase()
    .min(1, 'Email is required.')
    .max(254, 'Email is too long.')
    .regex(EMAIL_PATTERN, 'Enter a valid email address.')
);

// bcrypt only uses the first 72 bytes of a password, so we cap the length at 72.
const newPasswordField = asString(
  z
    .string()
    .min(8, 'Password must be at least 8 characters.')
    .max(72, 'Password must be at most 72 characters.')
    .regex(/[A-Za-z]/, 'Password must contain at least one letter.')
    .regex(/[0-9]/, 'Password must contain at least one number.')
);

const registerSchema = z.object({
  name: nameField,
  email: emailField,
  password: newPasswordField,
});

// Login does not re-check password strength; it only needs a value to compare.
const loginSchema = z.object({
  email: emailField,
  password: asString(
    z.string().min(1, 'Password is required.').max(72, 'Password must be at most 72 characters.')
  ),
});

module.exports = {
  asString,
  nameField,
  emailField,
  newPasswordField,
  registerSchema,
  loginSchema,
};