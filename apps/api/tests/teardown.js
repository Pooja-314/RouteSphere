import { afterAll } from '@jest/globals';
import { closeRedis } from '../src/lib/redis.js';

afterAll(closeRedis);
