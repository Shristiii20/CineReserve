// Input rules for the hold endpoints.

const { z } = require('zod');

// show_seats ids from the seat map. Accept numbers or strings, always work with strings.
const showSeatId = z.preprocess(
  (value) => (value == null ? '' : String(value)),
  z.string().regex(/^\d{1,18}$/, 'Invalid seat id.')
);

const createHoldSchema = z.object({
  showSeatIds: z
    .array(showSeatId, { message: 'Choose at least one seat.' })
    .min(1, 'Choose at least one seat.')
    .max(20, 'You can hold at most 20 seats at a time.'), // the per-channel limit is enforced by the policy
});

module.exports = { createHoldSchema };