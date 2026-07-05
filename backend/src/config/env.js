import dotenv from 'dotenv';

dotenv.config();

function requireEnv(name) {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

function parseIntEnv(name, fallback) {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isNaN(parsed) ? fallback : parsed;
}

export const config = {
  nodeEnv: process.env.NODE_ENV || 'development',
  port: parseIntEnv('PORT', 3000),
  youtubeApiKey: requireEnv('YOUTUBE_API_KEY'),
  allowedOrigins: (process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean),
  youtubeRequestTimeoutMs: parseIntEnv('YOUTUBE_REQUEST_TIMEOUT_MS', 8000),
  rateLimitWindowMs: parseIntEnv('RATE_LIMIT_WINDOW_MS', 60_000),
  rateLimitMaxRequests: parseIntEnv('RATE_LIMIT_MAX_REQUESTS', 30),
  searchCacheTtlMs: parseIntEnv('SEARCH_CACHE_TTL_MS', 600_000),
};

export const isProduction = config.nodeEnv === 'production';
