import Fastify, { FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import rawBody from 'fastify-raw-body';
import { env } from './config/env.js';
import { loggerConfig } from './utils/logger.js';
import { errorHandler } from './plugins/errorHandler.js';
import { registerSwagger } from './plugins/swagger.js';
import { healthRoutes } from './modules/health/health.routes.js';
import { webhookRoutes } from './modules/webhooks/webhook.routes.js';
import { userRoutes } from './modules/users/user.routes.js';
import { projectRoutes } from './modules/projects/project.routes.js';
import { installationRoutes } from './modules/installations/installation.routes.js';
import { agentRoutes } from './modules/agents/agent.routes.js';
import { internalRoutes } from './modules/internal/internal.routes.js';

export async function buildApp(): Promise<FastifyInstance> {
  const app = Fastify({
    logger: loggerConfig,
    requestIdHeader: 'x-correlation-id',
  });

  // Central error handler
  app.setErrorHandler(errorHandler);

  // Security middlewares
  await app.register(helmet, {
    contentSecurityPolicy: false, // Allows Swagger UI to load correctly
  });

  await app.register(cors, {
    origin: env.CORS_ORIGIN === '*' ? true : env.CORS_ORIGIN.split(','),
    credentials: true,
  });

  await app.register(rateLimit, {
    max: env.RATE_LIMIT_MAX,
    timeWindow: env.RATE_LIMIT_WINDOW_MS,
    allowList: ['127.0.0.1', 'localhost'], // Exempt localhost / internal calls from rate-limit if needed
  });

  // Preserve raw body for GitHub webhook HMAC SHA256 verification
  await app.register(rawBody, {
    field: 'rawBody',
    global: false,
    encoding: 'utf8',
    runFirst: true,
    routes: ['/webhooks/github'],
  });

  // Swagger / OpenAPI documentation
  await registerSwagger(app);

  // Register feature routes
  await app.register(healthRoutes);
  await app.register(webhookRoutes);
  await app.register(userRoutes);
  await app.register(projectRoutes);
  await app.register(installationRoutes);
  await app.register(agentRoutes);
  await app.register(internalRoutes);

  return app;
}
