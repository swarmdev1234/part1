import { FastifyInstance } from 'fastify';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';

export async function registerSwagger(app: FastifyInstance): Promise<void> {
  await app.register(swagger, {
    openapi: {
      info: {
        title: 'SwarmDev Core API',
        description:
          'Core Backend, GitHub App integration and BullMQ command queue for SwarmDev Autonomous Software Engineering Platform',
        version: '1.0.0',
        contact: {
          name: 'SwarmDev Team',
        },
      },
      servers: [
        {
          url: 'http://localhost:3000',
          description: 'Local development server',
        },
      ],
      tags: [
        { name: 'Projects', description: 'Workspace and project management APIs' },
        { name: 'Repositories', description: 'Repository association and GitHub repository access' },
        { name: 'Installations', description: 'GitHub App installation status and inspection' },
        { name: 'Agents', description: 'Agent execution dispatch and lifecycle management' },
        { name: 'Webhooks', description: 'GitHub App webhook receiver and event dispatch' },
        { name: 'Internal', description: 'Authenticated service-to-service communication (BFF, AOL, Monitoring)' },
        { name: 'Health', description: 'Health check, liveness, and readiness probes' },
      ],
      components: {
        securitySchemes: {
          ServiceToken: {
            type: 'apiKey',
            name: 'x-service-token',
            in: 'header',
            description: 'Internal service secret token (BFF, AOL, or Monitoring)',
          },
          UserContext: {
            type: 'apiKey',
            name: 'x-user-id',
            in: 'header',
            description: 'Forwarded internal user ID from authenticated BFF',
          },
        },
      },
    },
  });

  await app.register(swaggerUi, {
    routePrefix: '/docs',
    uiConfig: {
      docExpansion: 'list',
      deepLinking: true,
    },
  });
}
