import fs from 'node:fs';
import path from 'node:path';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import swaggerUi from 'swagger-ui-express';
import YAML from 'yaml';
import { config } from './config.js';
import { notFound } from './lib/errors.js';
import { authenticate, errorHandler, requestId } from './middleware/core.js';
import { router as admin } from './modules/admin.js';
import { router as ai } from './modules/ai.js';
import { router as analytics } from './modules/analytics.js';
import { router as auth } from './modules/auth.js';
import { router as delivery } from './modules/delivery.js';
import { router as dispatch } from './modules/dispatch.js';
import { router as drivers } from './modules/drivers.js';
import { router as fleet } from './modules/fleet.js';
import { router as incidents } from './modules/incidents.js';
import { router as notifications } from './modules/notifications.js';
import { router as routes } from './modules/routes.js';
import { router as shipments } from './modules/shipments.js';
import { router as system } from './modules/system.js';
import { router as tracking } from './modules/tracking.js';
import { router as warehouses } from './modules/warehouses.js';

const openapi = YAML.parse(fs.readFileSync(path.resolve(import.meta.dirname, '../openapi.yaml'), 'utf8'));

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1); // behind Render / reverse proxy
  app.use(requestId);
  app.use(helmet());
  app.use(cors({ origin: config.CORS_ORIGINS.split(',').map((s) => s.trim()), credentials: true }));
  app.use(express.json({ limit: '200kb' }));
  app.use(cookieParser());

  const limiter = (limit) => rateLimit({ windowMs: 60_000, limit, standardHeaders: 'draft-7', legacyHeaders: false,
    handler: (req, res) => res.status(429).json({ error: { code: 'RATE_LIMITED', message: 'Too many requests', requestId: req.id } }) });

  app.use('/', system);
  app.use('/api/v1', system);
  app.use('/api/docs', helmet({ contentSecurityPolicy: false }), swaggerUi.serve, swaggerUi.setup(openapi));
  app.get('/api/openapi.json', (_req, res) => res.json(openapi));

  const v1 = express.Router();
  v1.use('/auth/login', limiter(config.AUTH_RATE_LIMIT_PER_MIN)); // brute-force protection on credential checks
  v1.use('/auth', limiter(config.NODE_ENV === 'test' ? 10000 : 120), auth);
  v1.use(limiter(config.NODE_ENV === 'test' ? 10000 : 300), authenticate);
  v1.use('/shipments', shipments);
  v1.use('/fleet', fleet);
  v1.use('/drivers', drivers);
  v1.use('/warehouses', warehouses);
  v1.use('/dispatch', dispatch);
  v1.use('/deliveries', delivery);
  v1.use('/tracking', tracking);
  v1.use('/routes', routes);
  v1.use('/notifications', notifications);
  v1.use('/analytics', analytics);
  v1.use('/ai', ai);
  v1.use('/incidents', incidents);
  v1.use('/admin', admin);
  app.use('/api/v1', v1);

  app.use((_req, _res, next) => next(notFound('Route')));
  app.use(errorHandler);
  return app;
}
