import { FastifyPluginAsync } from 'fastify';
import { checkMongoHealth } from '../../database/connection.js';
import { checkRedisHealth } from '../../queue/connection.js';

export const healthRoutes: FastifyPluginAsync = async (fastify) => {
  // GET /health
  fastify.get(
    '/health',
    {
      schema: {
        description: 'Get overall service health and system information',
        tags: ['Health'],
      },
    },
    async (_req, reply) => {
      const mongo = await checkMongoHealth();
      const redis = await checkRedisHealth();
      const isHealthy = mongo.status === 'healthy' && redis.status === 'healthy';

      return reply.code(isHealthy ? 200 : 503).send({
        status: isHealthy ? 'healthy' : 'degraded',
        uptime: process.uptime(),
        timestamp: new Date().toISOString(),
        dependencies: {
          mongodb: mongo,
          redis,
        },
      });
    }
  );

  // GET /health/live - Liveness probe
  fastify.get(
    '/health/live',
    {
      schema: {
        description: 'Liveness probe to confirm backend process is responsive',
        tags: ['Health'],
      },
    },
    async (_req, reply) => {
      return reply.code(200).send({ status: 'alive', timestamp: new Date().toISOString() });
    }
  );

  // GET /health/ready - Readiness probe
  fastify.get(
    '/health/ready',
    {
      schema: {
        description: 'Readiness probe to verify all required dependencies are available',
        tags: ['Health'],
      },
    },
    async (_req, reply) => {
      const mongo = await checkMongoHealth();
      const redis = await checkRedisHealth();

      const ready = mongo.status === 'healthy' && redis.status === 'healthy';

      return reply.code(ready ? 200 : 503).send({
        ready,
        timestamp: new Date().toISOString(),
        dependencies: {
          mongodb: mongo,
          redis,
        },
      });
    }
  );
};
