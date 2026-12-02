/**
 * Validate `req.body` or `req.query` using a Zod schema and replace with parsed data.
 * @param {'body'|'query'} source
 * @param {import('zod').ZodTypeAny} schema
 */
function validate(source, schema) {
  return (req, res, next) => {
    const result = schema.safeParse(req[source]);
    if (!result.success) {
      return res.status(400).json({
        error: 'VALIDATION_ERROR',
        issues: result.error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      });
    }
    if (source === 'query') {
      req.validatedQuery = result.data;
    } else {
      req.validatedBody = result.data;
    }
    return next();
  };
}

module.exports = {
  validateBody: (schema) => validate('body', schema),
  validateQuery: (schema) => validate('query', schema),
};
