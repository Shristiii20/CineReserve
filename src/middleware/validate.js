// Runs a zod schema against the request and replaces the raw input with the cleaned data
// (trimmed, lowercased email, unknown fields removed). On failure the request ends with
// a 422 and a list of field errors.
//
//   validateBody(schema)  -> cleaned data replaces req.body
//   validateQuery(schema) -> cleaned data goes in req.validatedQuery
//                            (in Express 5, req.query is read-only, so we can't overwrite it)

const AppError = require('../utils/AppError');

function toValidationError(zodError) {
  const errors = zodError.issues.map((issue) => ({
    field: issue.path.join('.'),
    message: issue.message,
  }));
  return new AppError(errors[0].message, 422, errors);
}

function validateBody(schema) {
  return (req, res, next) => {
    const result = schema.safeParse(req.body ?? {});
    if (!result.success) {
      return next(toValidationError(result.error));
    }
    req.body = result.data;
    return next();
  };
}

function validateQuery(schema) {
  return (req, res, next) => {
    const result = schema.safeParse(req.query ?? {});
    if (!result.success) {
      return next(toValidationError(result.error));
    }
    req.validatedQuery = result.data;
    return next();
  };
}

module.exports = { validateBody, validateQuery };