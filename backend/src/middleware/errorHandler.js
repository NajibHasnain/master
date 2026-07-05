import { ApiError } from '../utils/ApiError.js';

export function notFoundHandler(req, res) {
  res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Route not found.' } });
}

// Centralized error handler: known ApiErrors return their intended status and
// a client-safe message; anything else is logged server-side and reported as
// a generic 500 so internal details never leak to the extension.
export function errorHandler(err, req, res, next) {
  if (err instanceof ApiError) {
    return res.status(err.statusCode).json({ error: { code: err.code, message: err.message } });
  }

  if (err.message === 'Not allowed by CORS') {
    return res.status(403).json({ error: { code: 'ORIGIN_NOT_ALLOWED', message: 'This origin is not permitted to call this API.' } });
  }

  console.error('Unhandled error:', err);
  res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Something went wrong. Please try again.' } });
}
