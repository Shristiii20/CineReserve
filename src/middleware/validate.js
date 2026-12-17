// Runs a zod schema against req.body. On success req.body is replaced with the
// cleaned data (trimmed, lowercased email, unknown fields removed).
// On failure the request ends with a 422 and a list of field errors.

const AppError = require('../utils/AppError');

function validateBody(schema) {
  return (req, res, next) => {
    const result = schema.safeParse(req.body ?? {});

    if (!result.success) {
      const errors = result.error.issues.map((issue) => ({
        field: issue.path.join('.'),
        message: issue.message,
      }));
      return next(new AppError(errors[0].message, 422, errors));
    }

    req.body = result.data;
    return next();
  };
}

module.exports = { validateBody };