import { FastifyPluginAsync } from 'fastify';
import { requireUserContext } from '../auth/serviceAuth.middleware.js';
import { installationService } from './installation.service.js';
import { repositoryService } from '../repositories/repository.service.js';
import { env } from '../../config/env.js';
import { NotFoundError } from '../../utils/errors.js';

export const installationRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.addHook('preHandler', requireUserContext);

  // GET /api/v1/installations
  fastify.get(
    '/api/v1/installations',
    {
      schema: {
        description: 'List all GitHub App installations',
        tags: ['Installations'],
      },
    },
    async (_req, reply) => {
      const installations = await installationService.listInstallations();
      return reply.code(200).send({ installations });
    }
  );

  // GET /api/v1/installations/:installationId
  fastify.get<{ Params: { installationId: string } }>(
    '/api/v1/installations/:installationId',
    {
      schema: {
        description: 'Get details of a specific GitHub App installation',
        tags: ['Installations'],
        params: {
          type: 'object',
          properties: {
            installationId: { type: 'string' },
          },
          required: ['installationId'],
        },
      },
    },
    async (req, reply) => {
      const idNum = Number(req.params.installationId);
      const installation = !isNaN(idNum)
        ? await installationService.getInstallationByGithubId(idNum)
        : await installationService.getInstallationById(req.params.installationId);

      if (!installation) {
        throw new NotFoundError(`Installation not found: ${req.params.installationId}`);
      }

      return reply.code(200).send({ installation });
    }
  );

  // GET /api/v1/installations/:installationId/repositories
  fastify.get<{ Params: { installationId: string } }>(
    '/api/v1/installations/:installationId/repositories',
    {
      schema: {
        description: 'List repositories accessible to a specific installation',
        tags: ['Installations'],
        params: {
          type: 'object',
          properties: {
            installationId: { type: 'string' },
          },
          required: ['installationId'],
        },
      },
    },
    async (req, reply) => {
      const idNum = Number(req.params.installationId);
      let installation = !isNaN(idNum)
        ? await installationService.getInstallationByGithubId(idNum)
        : await installationService.getInstallationById(req.params.installationId);

      if (!installation) {
        throw new NotFoundError(`Installation not found: ${req.params.installationId}`);
      }

      const repositories = await installationService.syncInstallationRepositories(
        installation.githubInstallationId
      );

      return reply.code(200).send({ repositories });
    }
  );

  // GET /api/v1/github/installation-status
  fastify.get(
    '/api/v1/github/installation-status',
    {
      schema: {
        description: 'Check GitHub App installation configuration and get installation link',
        tags: ['Installations'],
      },
    },
    async (_req, reply) => {
      const installUrl = `https://github.com/apps/${env.GITHUB_APP_SLUG}/installations/new`;
      return reply.code(200).send({
        appName: env.GITHUB_APP_NAME,
        appSlug: env.GITHUB_APP_SLUG,
        installUrl,
        isMockMode: env.GITHUB_MOCK_MODE,
      });
    }
  );

  // GET /api/v1/github/repositories
  fastify.get(
    '/api/v1/github/repositories',
    {
      schema: {
        description: 'List all available repositories across active installations',
        tags: ['Repositories'],
      },
    },
    async (_req, reply) => {
      const repositories = await repositoryService.listAvailableRepositories();
      return reply.code(200).send({ repositories });
    }
  );
};
