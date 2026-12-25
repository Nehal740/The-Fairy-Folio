'use strict';
const { badRequest } = require('../errors');

function fieldErrors(zodError) {
  const out = {};
  for (const issue of zodError.issues) {
    const key = issue.path.length ? issue.path.join('.') : '_';
    if (!out[key]) out[key] = issue.message;
  }
  return out;
}

/** validate(schema, 'body' | 'query' | 'params') — replaces req[source] with the parsed, typed value. */
const validate = (schema, source = 'body') => (req, res, next) => {
  const result = schema.safeParse(req[source] === undefined ? {} : req[source]);
  if (!result.success) return next(badRequest('Please check the highlighted fields.', fieldErrors(result.error), 'VALIDATION'));
  req[source] = result.data;
  return next();
};

module.exports = { validate, fieldErrors };
