// Input rules for the show-scheduling endpoints.
//
// The owner types a DATE and a TIME in Indian time. We never accept a computed end time
// from the client: the server always calculates it.

const { z } = require('zod');
const { isRealDate } = require('../utils/dates');

const emptyIfMissing = (value) => (value == null ? '' : value);

const idField = (label) =>
  z.preprocess((value) => (value == null ? '' : String(value)), z.string().regex(/^\d{1,18}$/, `Choose a ${label}.`));

const dateField = z.preprocess(
  emptyIfMissing,
  z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be in YYYY-MM-DD format.')
    .refine(isRealDate, 'Enter a valid date.')
);

const timeField = z.preprocess(
  emptyIfMissing,
  z.string().trim().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Time must look like 14:30.')
);

const intervalField = z.preprocess(
  (value) => (value === '' || value == null ? 15 : Number(value)),
  z
    .number({ message: 'Interval must be a number of minutes.' })
    .int('Interval must be a whole number of minutes.')
    .min(0, 'Interval cannot be negative.')
    .max(60, 'Interval must be at most 60 minutes.')
);

// Optional price overrides in RUPEES per seat category, e.g. { "Classic": 180, "Premium": 260 }.
const pricesField = z.preprocess(
  (value) => (value == null ? {} : value),
  z
    .record(
      z.string(),
      z
        .number({ message: 'Prices must be numbers.' })
        .min(1, 'Prices must be at least ₹1.')
        .max(10000, 'Prices must be at most ₹10,000.')
    )
    .refine((prices) => Object.keys(prices).length <= 10, 'Too many price entries.')
    .refine(
      (prices) => Object.values(prices).every((price) => Math.abs(price * 100 - Math.round(price * 100)) < 1e-6),
      'Prices can have at most 2 decimal places.'
    )
);

const createShowSchema = z.object({
  screenId: idField('screen'),
  movieId: idField('movie'),
  language: z.preprocess(
    emptyIfMissing,
    z.string().trim().min(1, 'Choose a language.').max(50, 'Language name is too long.')
  ),
  date: dateField,
  time: timeField,
  intervalMinutes: intervalField,
  prices: pricesField,
});

const rescheduleShowSchema = z.object({
  date: dateField,
  time: timeField,
});

const cancelShowSchema = z.object({
  reason: z.preprocess(
    emptyIfMissing,
    z
      .string()
      .trim()
      .max(300, 'Reason must be at most 300 characters.')
      .transform((value) => (value === '' ? null : value))
  ),
});

const scheduleQuerySchema = z.object({
  date: z.preprocess(
    (value) => (value === '' || value == null ? undefined : value),
    z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be in YYYY-MM-DD format.')
      .refine(isRealDate, 'Enter a valid date.')
      .optional()
  ),
});

module.exports = { createShowSchema, rescheduleShowSchema, cancelShowSchema, scheduleQuerySchema };