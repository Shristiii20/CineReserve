// Input rules for the booking endpoints.

const { z } = require('zod');

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const createBookingSchema = z.object({
  holdId: z.preprocess(
    (value) => (value == null ? '' : String(value)),
    z.string().regex(UUID_PATTERN, 'Invalid hold id.')
  ),
});

module.exports = { createBookingSchema };