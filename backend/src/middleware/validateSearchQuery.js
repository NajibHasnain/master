import { ApiError } from '../utils/ApiError.js';

const MAX_PROMPT_LENGTH = 100;

export function validateSearchQuery(req, res, next) {
  const { prompt, pageToken } = req.body ?? {};

  if (typeof prompt !== 'string' || prompt.trim().length === 0) {
    throw new ApiError(400, 'INVALID_PROMPT', 'A non-empty "prompt" string is required.');
  }

  if (prompt.length > MAX_PROMPT_LENGTH) {
    throw new ApiError(400, 'PROMPT_TOO_LONG', `"prompt" must be ${MAX_PROMPT_LENGTH} characters or fewer.`);
  }

  if (pageToken !== undefined && typeof pageToken !== 'string') {
    throw new ApiError(400, 'INVALID_PAGE_TOKEN', '"pageToken" must be a string.');
  }

  req.body.prompt = prompt.trim();
  next();
}
