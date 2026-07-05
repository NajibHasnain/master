import { Router } from 'express';

export const healthRouter = Router();

// Unauthenticated, uncached liveness probe for load balancers / uptime checks.
healthRouter.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});
