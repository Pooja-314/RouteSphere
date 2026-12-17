process.env.NODE_ENV = 'test';
process.env.DATABASE_URL ??= 'postgres://postgres:postgres@localhost:5432/routesphere_test';
process.env.REDIS_URL ??= 'redis://localhost:6379';
process.env.JWT_ACCESS_SECRET = 'test-secret-test-secret-test-secret-123';
process.env.SERVICE_TOKEN ??= 'svc-test-token-0001';
process.env.ROUTING_SERVICE_URL ??= 'http://127.0.0.1:8001';
process.env.TRACKING_SERVICE_URL ??= 'http://127.0.0.1:8002';
process.env.QUEUE_PREFIX ??= 'routesphere-test';
