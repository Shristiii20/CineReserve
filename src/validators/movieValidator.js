// Input rules for the catalogue endpoints.
//
// Query-string values always arrive as text, and an empty drop-down sends "genre=".
// `optional()` turns empty values into "not provided".

const { z } = require('zod');

const FORMATS = ['2D', '3D', 'IMAX', '4DX', 'DOLBY_CINEMA'];

const optional = (schema) =>
  z.preprocess((value) => (value === '' || value == null ? undefined : value), schema.optional());

// "2026-02-31" matches the pattern but isn't a real day, so check for that too.
function isRealDate(value) {
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

const textFilter = (max) => optional(z.string().trim().max(max, 'Filter value is too long.'));

const dateFilter = optional(
  z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be in YYYY-MM-DD format.')
    .refine(isRealDate, 'Enter a valid date.')
);

const formatFilter = optional(
  z.enum(FORMATS, { message: `Format must be one of: ${FORMATS.join(', ')}.` })
);

const pageField = optional(
  z.coerce
    .number()
    .int('Page must be a whole number.')
    .min(1, 'Page must be at least 1.')
    .max(10000, 'Page is too large.')
);

const limitField = optional(
  z.coerce
    .number()
    .int('Limit must be a whole number.')
    .min(1, 'Limit must be at least 1.')
    .max(50, 'Limit must be at most 50.')
);

const listMoviesSchema = z.object({
  status: optional(z.enum(['NOW_SHOWING', 'UPCOMING'], { message: 'Status must be NOW_SHOWING or UPCOMING.' })),
  genre: textFilter(50),
  language: textFilter(50),
  city: textFilter(100),
  date: dateFilter,
  format: formatFilter,
  sort: optional(
    z.enum(['release', 'soonest', 'rating', 'title'], {
      message: 'Sort must be one of: release, soonest, rating, title.',
    })
  ),
  q: textFilter(100),
  page: pageField,
  limit: limitField,
});

const showtimesQuerySchema = z.object({
  city: textFilter(100),
  date: dateFilter,
  format: formatFilter,
  language: textFilter(50),
});

const paginationSchema = z.object({
  page: pageField,
  limit: limitField,
});

// A rating of 1 to 5, and an optional written review.
const reviewSchema = z.object({
  rating: z.preprocess(
    (value) => (value === '' || value == null ? NaN : Number(value)),
    z
      .number({ message: 'Choose a rating from 1 to 5.' })
      .int('Choose a rating from 1 to 5.')
      .min(1, 'Choose a rating from 1 to 5.')
      .max(5, 'Choose a rating from 1 to 5.')
  ),
  review: z.preprocess(
    (value) => (value == null ? '' : value),
    z
      .string()
      .trim()
      .max(1000, 'Review must be at most 1000 characters.')
      .transform((value) => (value === '' ? null : value))
  ),
});

module.exports = { listMoviesSchema, showtimesQuerySchema, paginationSchema, reviewSchema };