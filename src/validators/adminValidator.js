// Input rules for the admin endpoints.
//
// Update ("PATCH") semantics: a field that is MISSING means "leave it alone". A field set
// to an empty value on a nullable field (description, poster, trailer) means "clear it".

const { z } = require('zod');

const CERTIFICATIONS = ['U', 'UA', 'A', 'S'];
const MOVIE_STATUSES = ['UPCOMING', 'NOW_SHOWING', 'ARCHIVED'];
const APPROVAL_STATUSES = ['PENDING', 'APPROVED', 'REJECTED'];
const LOCAL_POSTER_PATTERN = /^\/uploads\/posters\/[A-Za-z0-9._-]+$/;

function isRealDate(value) {
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function isHttpsUrl(value) {
  try {
    return new URL(value).protocol === 'https:';
  } catch (err) {
    return false;
  }
}

const emptyIfMissing = (value) => (value == null ? '' : value);

// ----- Field builders -----

const requiredText = (label, max) =>
  z.preprocess(
    emptyIfMissing,
    z.string().trim().min(1, `${label} is required.`).max(max, `${label} must be at most ${max} characters.`)
  );

// Optional text: empty becomes null in the database.
const nullableText = (label, max) =>
  z.preprocess(
    emptyIfMissing,
    z
      .string()
      .trim()
      .max(max, `${label} must be at most ${max} characters.`)
      .transform((value) => (value === '' ? null : value))
  );

const trailerUrlField = z.preprocess(
  emptyIfMissing,
  z
    .string()
    .trim()
    .max(500, 'Trailer URL is too long.')
    .refine((value) => value === '' || isHttpsUrl(value), 'Trailer URL must start with https://')
    .transform((value) => (value === '' ? null : value))
);

// An external https:// image, or one of OUR uploaded posters.
const posterUrlField = z.preprocess(
  emptyIfMissing,
  z
    .string()
    .trim()
    .max(500, 'Poster URL is too long.')
    .refine(
      (value) => value === '' || isHttpsUrl(value) || LOCAL_POSTER_PATTERN.test(value),
      'Poster URL must start with https:// or be an uploaded poster.'
    )
    .transform((value) => (value === '' ? null : value))
);

const durationField = z.preprocess(
  (value) => (value === '' || value == null ? NaN : Number(value)),
  z
    .number({ message: 'Duration must be a number of minutes.' })
    .int('Duration must be a whole number of minutes.')
    .min(1, 'Duration must be at least 1 minute.')
    .max(600, 'Duration must be at most 600 minutes.')
);

const releaseDateField = z.preprocess(
  emptyIfMissing,
  z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Release date must be in YYYY-MM-DD format.')
    .refine(isRealDate, 'Enter a valid release date.')
);

const certificationField = z.enum(CERTIFICATIONS, {
  message: 'Choose a certification: U, UA, A or S.',
});

// Names are lower-cased and de-duplicated; the service matches them to rows case-insensitively.
const nameList = (label, plural, max) =>
  z
    .array(z.string().trim().min(1).max(50), { message: `Choose at least one ${label}.` })
    .min(1, `Choose at least one ${label}.`)
    .max(max, `Choose at most ${max} ${plural}.`)
    .transform((list) => [...new Set(list.map((name) => name.toLowerCase()))]);

const castCrewField = z.preprocess(
  (value) => (value == null ? [] : value),
  z
    .array(
      z.object({
        name: requiredText('Cast or crew name', 100),
        role: requiredText('Role', 50),
      })
    )
    .max(30, 'At most 30 cast and crew entries.')
);

const fields = {
  title: requiredText('Title', 200),
  description: nullableText('Description', 2000),
  durationMinutes: durationField,
  releaseDate: releaseDateField,
  certification: certificationField,
  posterUrl: posterUrlField,
  trailerUrl: trailerUrlField,
  genres: nameList('genre', 'genres', 6),
  languages: nameList('language', 'languages', 10),
  castCrew: castCrewField,
};

// ----- Movies -----

const createMovieSchema = z.object({
  ...fields,
  status: z.enum(['UPCOMING', 'NOW_SHOWING'], { message: 'Status must be UPCOMING or NOW_SHOWING.' }),
});

const updateMovieSchema = z
  .object({
    title: fields.title.optional(),
    description: fields.description.optional(),
    durationMinutes: fields.durationMinutes.optional(),
    releaseDate: fields.releaseDate.optional(),
    certification: fields.certification.optional(),
    posterUrl: fields.posterUrl.optional(),
    trailerUrl: fields.trailerUrl.optional(),
    genres: fields.genres.optional(),
    languages: fields.languages.optional(),
    castCrew: fields.castCrew.optional(),
    status: z.enum(MOVIE_STATUSES, { message: 'Status must be UPCOMING, NOW_SHOWING or ARCHIVED.' }).optional(),
  })
  .refine(
    (data) => Object.values(data).some((value) => value !== undefined),
    'Provide at least one field to update.'
  );

// ----- List queries -----

const optional = (schema) =>
  z.preprocess((value) => (value === '' || value == null ? undefined : value), schema.optional());

const pageField = optional(
  z.coerce.number().int('Page must be a whole number.').min(1, 'Page must be at least 1.').max(10000, 'Page is too large.')
);
const limitField = optional(
  z.coerce.number().int('Limit must be a whole number.').min(1, 'Limit must be at least 1.').max(50, 'Limit must be at most 50.')
);

const adminListMoviesSchema = z.object({
  status: optional(z.enum(MOVIE_STATUSES, { message: 'Status must be UPCOMING, NOW_SHOWING or ARCHIVED.' })),
  q: optional(z.string().trim().max(100, 'Search text is too long.')),
  page: pageField,
  limit: limitField,
});

const adminListTheatresSchema = z.object({
  status: optional(z.enum(APPROVAL_STATUSES, { message: 'Status must be PENDING, APPROVED or REJECTED.' })),
  page: pageField,
  limit: limitField,
});

const auditQuerySchema = z.object({
  entityType: optional(z.string().trim().max(50, 'Entity type is too long.')),
  action: optional(z.string().trim().max(80, 'Action is too long.')),
  page: pageField,
  limit: limitField,
});

// ----- Theatre rejection -----

const rejectTheatreSchema = z.object({
  reason: nullableText('Reason', 300),
});

module.exports = {
  createMovieSchema,
  updateMovieSchema,
  adminListMoviesSchema,
  adminListTheatresSchema,
  auditQuerySchema,
  rejectTheatreSchema,
};