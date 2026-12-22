// Input rules for the theatre-owner endpoints.

const { z } = require('zod');

const FORMATS = ['2D', '3D', 'IMAX', '4DX', 'DOLBY_CINEMA'];
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
const SEAT_REF_PATTERN = /^[A-Za-z]\d{1,2}$/;

const emptyIfMissing = (value) => (value == null ? '' : value);

// ----- Field builders -----

const requiredText = (label, min, max) =>
  z.preprocess(
    emptyIfMissing,
    z
      .string()
      .trim()
      .min(min, min === 1 ? `${label} is required.` : `${label} must be at least ${min} characters.`)
      .max(max, `${label} must be at most ${max} characters.`)
  );

const intField = (label, min, max) =>
  z.preprocess(
    (value) => (value === '' || value == null ? NaN : Number(value)),
    z
      .number({ message: `${label} must be a number.` })
      .int(`${label} must be a whole number.`)
      .min(min, `${label} must be at least ${min}.`)
      .max(max, `${label} must be at most ${max}.`)
  );

const timeField = (label, fallback) =>
  z.preprocess(
    (value) => (value == null || value === '' ? fallback : value),
    z.string().trim().regex(TIME_PATTERN, `${label} must be a time like 09:30.`)
  );

const amenitiesField = z.preprocess(
  (value) => (value == null ? [] : value),
  z
    .array(z.string().trim().min(1, 'Amenities cannot be blank.').max(40, 'Each amenity must be at most 40 characters.'))
    .max(12, 'At most 12 amenities.')
    .transform((list) => [...new Set(list)])
);

const formatField = z.enum(FORMATS, { message: `Format must be one of: ${FORMATS.join(', ')}.` });

// ----- Theatres -----

const createTheatreSchema = z.object({
  name: requiredText('Theatre name', 2, 150),
  cityId: intField('City', 1, 2147483647),
  address: requiredText('Address', 5, 300),
  amenities: amenitiesField,
  opensAt: timeField('Opening time', '09:00'),
  closesAt: timeField('Closing time', '23:59'),
});

// City can't be changed after registration, so it isn't part of this schema
// (and zod would strip it anyway).
const updateTheatreSchema = z
  .object({
    name: requiredText('Theatre name', 2, 150).optional(),
    address: requiredText('Address', 5, 300).optional(),
    amenities: amenitiesField.optional(),
    opensAt: timeField('Opening time', '09:00').optional(),
    closesAt: timeField('Closing time', '23:59').optional(),
  })
  .refine(
    (data) => Object.values(data).some((value) => value !== undefined),
    'Provide at least one field to update.'
  );

// ----- Seat layout -----

const layoutSchema = z
  .object({
    rows: intField('Rows', 1, 26),
    seatsPerRow: intField('Seats per row', 1, 40),
    aisleAfter: z.preprocess(
      (value) => (value === '' || value == null ? 0 : Number(value)),
      z
        .number({ message: 'Aisle position must be a number.' })
        .int('Aisle position must be a whole number.')
        .min(0, 'Aisle position cannot be negative.')
        .max(39, 'Aisle position is too large.')
    ),
    categoryBlocks: z
      .array(
        z.object({
          category: requiredText('Category', 1, 30),
          rows: intField('Rows in a category block', 1, 26),
        }),
        { message: 'Add at least one category block.' }
      )
      .min(1, 'Add at least one category block.')
      .max(10, 'At most 10 category blocks.'),
    accessible: z.preprocess(
      (value) => (value == null ? [] : value),
      z
        .array(z.string().trim().regex(SEAT_REF_PATTERN, 'Accessible seats look like "A1".'))
        .max(40, 'At most 40 accessible seats.')
        .transform((list) => [...new Set(list.map((ref) => ref.toUpperCase()))])
    ),
  })
  .superRefine((layout, ctx) => {
    const blockRows = layout.categoryBlocks.reduce((sum, block) => sum + block.rows, 0);
    if (blockRows !== layout.rows) {
      ctx.addIssue({
        code: 'custom',
        path: ['categoryBlocks'],
        message: `Category blocks add up to ${blockRows} rows, but the layout has ${layout.rows}.`,
      });
    }
    if (layout.rows * layout.seatsPerRow > 600) {
      ctx.addIssue({ code: 'custom', path: ['seatsPerRow'], message: 'A screen can have at most 600 seats.' });
    }
    if (layout.aisleAfter >= layout.seatsPerRow) {
      ctx.addIssue({
        code: 'custom',
        path: ['aisleAfter'],
        message: 'The aisle must come before the last seat of the row.',
      });
    }
  });

// ----- Screens -----

const createScreenSchema = z.object({
  name: requiredText('Screen name', 1, 50),
  format: formatField,
  cleaningMinutes: z.preprocess(
    (value) => (value === '' || value == null ? 20 : Number(value)),
    z
      .number({ message: 'Cleaning time must be a number of minutes.' })
      .int('Cleaning time must be a whole number of minutes.')
      .min(0, 'Cleaning time cannot be negative.')
      .max(120, 'Cleaning time must be at most 120 minutes.')
  ),
  layout: layoutSchema,
});

const updateScreenSchema = z
  .object({
    name: requiredText('Screen name', 1, 50).optional(),
    format: formatField.optional(),
    cleaningMinutes: intField('Cleaning time', 0, 120).optional(),
    isActive: z.boolean({ message: 'isActive must be true or false.' }).optional(),
  })
  .refine(
    (data) => Object.values(data).some((value) => value !== undefined),
    'Provide at least one field to update.'
  );

// ----- Seat edits -----

const seatChange = z
  .object({
    id: z.preprocess((value) => (value == null ? '' : String(value)), z.string().regex(/^\d{1,18}$/, 'Invalid seat id.')),
    isActive: z.boolean().optional(),
    isAccessible: z.boolean().optional(),
  })
  .refine(
    (seat) => seat.isActive !== undefined || seat.isAccessible !== undefined,
    'Each seat change needs isActive or isAccessible.'
  );

const updateSeatsSchema = z.object({
  seats: z
    .array(seatChange, { message: 'Send a list of seats.' })
    .min(1, 'Send at least one seat.')
    .max(600, 'Too many seats in one request.'),
});

module.exports = {
  createTheatreSchema,
  updateTheatreSchema,
  layoutSchema,
  createScreenSchema,
  updateScreenSchema,
  updateSeatsSchema,
};