'use strict';
/** Application errors carry an HTTP status and a stable machine-readable code. */
class AppError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

module.exports = {
  AppError,
  badRequest: (msg = 'Invalid request', details, code = 'BAD_REQUEST') => new AppError(400, code, msg, details),
  unauthorized: (msg = 'Please sign in to continue.', code = 'UNAUTHENTICATED') => new AppError(401, code, msg),
  forbidden: (msg = 'You do not have permission to do that.', code = 'FORBIDDEN') => new AppError(403, code, msg),
  notFound: (msg = 'Not found', code = 'NOT_FOUND') => new AppError(404, code, msg),
  conflict: (msg = 'Conflict', code = 'CONFLICT', details) => new AppError(409, code, msg, details),
  unprocessable: (msg, code = 'UNPROCESSABLE', details) => new AppError(422, code, msg, details),
  tooMany: (msg = 'Too many requests. Please try again later.') => new AppError(429, 'RATE_LIMITED', msg),
  unavailable: (msg, code = 'UNAVAILABLE') => new AppError(503, code, msg),
};
