import rateLimit from 'express-rate-limit';
import { config } from '../config/env.js';

// Defense-in-depth for traditional long-lived deployments (EC2 / Elastic
// Beanstalk / containers). Note: this is per-process in-memory state, so it
// resets on restart and does not coordinate across multiple instances behind
// a load balancer — for multi-instance deployments, pair this with a
// load-balancer or API-Gateway-level usage plan for a hard global ceiling.
export const searchRateLimiter = rateLimit({
  windowMs: config.rateLimitWindowMs,
  max: config.rateLimitMaxRequests,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: { code: 'RATE_LIMITED', message: 'Too many requests. Please slow down.' } },
});
