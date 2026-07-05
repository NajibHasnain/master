import cors from 'cors';
import { config, isProduction } from '../config/env.js';

// Only the packaged Chrome extension should call this API. Origins are
// explicit chrome-extension://<id> values from ALLOWED_ORIGINS — never '*'.
// In development, requests with no Origin header (curl, server-to-server
// health checks) are also allowed since they can't be spoofed cross-origin.
export const corsMiddleware = cors({
  origin(origin, callback) {
    if (!origin && !isProduction) return callback(null, true);
    if (origin && config.allowedOrigins.includes(origin)) return callback(null, true);
    callback(new Error('Not allowed by CORS'));
  },
  methods: ['GET', 'POST'],
});
