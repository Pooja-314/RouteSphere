import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().default(4000),
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().default('redis://localhost:6379'),
  JWT_ACCESS_SECRET: z.string().min(32),
  ACCESS_TOKEN_TTL_SEC: z.coerce.number().default(900),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().default(7),
  CORS_ORIGINS: z.string().default('http://localhost:3000'),
  ROUTING_SERVICE_URL: z.string().default('http://localhost:8001'),
  TRACKING_SERVICE_URL: z.string().default('http://localhost:8002'),
  SERVICE_TOKEN: z.string().min(16),
  AI_PROVIDER: z.enum(['mock', 'openai-compatible']).default('mock'),
  AI_BASE_URL: z.string().optional(),
  AI_API_KEY: z.string().optional(),
  AI_MODEL: z.string().default('mock-logistics-v1'),
  AI_TIMEOUT_MS: z.coerce.number().default(8000),
  AI_MAX_RETRIES: z.coerce.number().default(2),
  AI_DAILY_REQUEST_LIMIT: z.coerce.number().default(500),
  QUEUE_ENABLED: z.enum(['true', 'false']).default('true').transform((v) => v === 'true'),
  AUTH_RATE_LIMIT_PER_MIN: z.coerce.number().default(process.env.NODE_ENV === 'test' ? 1000 : 20),
  COOKIE_SECURE: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  // Fail fast with names only; never print values (they may be secrets).
  console.error('Invalid configuration:', parsed.error.issues.map((i) => i.path.join('.')).join(', '));
  process.exit(1);
}
export const config = parsed.data;
