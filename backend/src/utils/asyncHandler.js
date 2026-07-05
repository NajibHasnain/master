// Wraps an async route/controller so rejected promises reach Express's error handler
// instead of crashing the process or hanging the request.
export function asyncHandler(fn) {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}
