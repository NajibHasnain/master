import express from 'express';
import helmet from 'helmet';
import morgan from 'morgan';
import { isProduction } from './config/env.js';
import { corsMiddleware } from './middleware/cors.js';
import { notFoundHandler, errorHandler } from './middleware/errorHandler.js';
import { searchRouter } from './routes/search.routes.js';
import { healthRouter } from './routes/health.routes.js';

export const app = express();

// Deployed behind a load balancer (Elastic Beanstalk/ALB) in production, so
// req.ip must be read from X-Forwarded-For rather than the socket address.
if (isProduction) app.set('trust proxy', 1);

app.use(helmet());
app.use(corsMiddleware);
app.use(express.json({ limit: '10kb' }));
app.use(morgan(isProduction ? 'combined' : 'dev'));

app.use('/api', healthRouter);
app.use('/api', searchRouter);

app.use(notFoundHandler);
app.use(errorHandler);
