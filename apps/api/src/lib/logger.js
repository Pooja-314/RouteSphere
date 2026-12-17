import pino from 'pino';

// Secrets and precise location never reach logs.
export const redact = {
  paths: ['req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]', '*.password', '*.passwordHash', '*.token', '*.refreshToken', '*.lat', '*.lng', '*.apiKey'],
  censor: '[REDACTED]',
};
export const logger = pino({
  level: process.env.LOG_LEVEL || (process.env.NODE_ENV === 'test' ? 'silent' : 'info'),
  base: { service: 'routesphere-api' },
  redact,
});
