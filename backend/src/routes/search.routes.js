import { Router } from 'express';
import { search } from '../controllers/search.controller.js';
import { validateSearchQuery } from '../middleware/validateSearchQuery.js';
import { searchRateLimiter } from '../middleware/rateLimiter.js';
import { asyncHandler } from '../utils/asyncHandler.js';

export const searchRouter = Router();

searchRouter.post('/search', searchRateLimiter, validateSearchQuery, asyncHandler(search));
