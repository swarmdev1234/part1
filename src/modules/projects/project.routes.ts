import { FastifyPluginAsync } from 'fastify';
import { requireUserContext } from '../auth/serviceAuth.middleware.js';
import { requireProjectAccess, requireProjectOwner } from '../auth/projectAuth.middleware.js';
import {
  CreateProjectSchema,
  UpdateProjectSchema,
  AssociateRepositorySchema,
} from './project.schemas.js';
import { projectService } from './project.service.js';
import { repositoryService } from '../repositories/repository.service.js';
import { ValidationError } from '../../utils/errors.js';

export const projectRoutes: FastifyPluginAsync = async (fastify) => {
  // All project routes require authenticated user context from BFF
  fastify.addHook('preHandler', requireUserContext);

  // POST /api/v1/projects - Create project
  fastify.post(
    '/api/v1/projects',
    {
      schema: {
        description: 'Create a new project workspace',
        tags: ['Projects'],
        body: {
          type: 'object',
          properties: {
            name: { type: 'string', minLength: 1, maxLength: 100 },
            description: { type: 'string', maxLength: 500 },
          },
          required: ['name'],
        },
        response: {
          201: {
            type: 'object',
            properties: {
              project: {
                type: 'object',
                properties: {
                  _id: { type: 'string' },
                  name: { type: 'string' },
                  description: { type: 'string' },
                  ownerUserId: { type: 'string' },
                  members: { type: 'array' },
                  createdAt: { type: 'string' },
                  updatedAt: { type: 'string' },
                },
              },
            },
          },
        },
      },
    },
    async (req, reply) => {
      const parseResult = CreateProjectSchema.safeParse(req.body);
      if (!parseResult.success) {
        throw new ValidationError('Invalid project payload', parseResult.error.issues);
      }

      const project = await projectService.createProject(req.user!._id, parseResult.data);
      return reply.code(201).send({ project });
    }
  );

  // GET /api/v1/projects - List user's projects
  fastify.get(
    '/api/v1/projects',
    {
      schema: {
        description: 'List all projects accessible to the authenticated user',
        tags: ['Projects'],
        response: {
          200: {
            type: 'object',
            properties: {
              projects: { type: 'array' },
            },
          },
        },
      },
    },
    async (req, reply) => {
      const projects = await projectService.listUserProjects(req.user!._id);
      return reply.code(200).send({ projects });
    }
  );

  // GET /api/v1/projects/:projectId - Get project details
  fastify.get<{ Params: { projectId: string } }>(
    '/api/v1/projects/:projectId',
    {
      preHandler: [requireProjectAccess],
      schema: {
        description: 'Get project details by ID',
        tags: ['Projects'],
        params: {
          type: 'object',
          properties: {
            projectId: { type: 'string' },
          },
          required: ['projectId'],
        },
      },
    },
    async (req, reply) => {
      return reply.code(200).send({ project: req.project });
    }
  );

  // PATCH /api/v1/projects/:projectId - Update project
  fastify.patch<{ Params: { projectId: string } }>(
    '/api/v1/projects/:projectId',
    {
      preHandler: [requireProjectOwner],
      schema: {
        description: 'Update project name or description (owner only)',
        tags: ['Projects'],
        params: {
          type: 'object',
          properties: {
            projectId: { type: 'string' },
          },
          required: ['projectId'],
        },
        body: {
          type: 'object',
          properties: {
            name: { type: 'string' },
            description: { type: 'string' },
          },
        },
      },
    },
    async (req, reply) => {
      const parseResult = UpdateProjectSchema.safeParse(req.body);
      if (!parseResult.success) {
        throw new ValidationError('Invalid update payload', parseResult.error.issues);
      }

      const project = await projectService.updateProject(
        req.params.projectId,
        req.user!._id,
        parseResult.data
      );
      return reply.code(200).send({ project });
    }
  );

  // DELETE /api/v1/projects/:projectId - Delete project
  fastify.delete<{ Params: { projectId: string } }>(
    '/api/v1/projects/:projectId',
    {
      preHandler: [requireProjectOwner],
      schema: {
        description: 'Delete a project (owner only)',
        tags: ['Projects'],
        params: {
          type: 'object',
          properties: {
            projectId: { type: 'string' },
          },
          required: ['projectId'],
        },
      },
    },
    async (req, reply) => {
      await projectService.deleteProject(req.params.projectId, req.user!._id);
      return reply.code(200).send({ success: true, message: 'Project deleted' });
    }
  );

  // POST /api/v1/projects/:projectId/repositories - Associate repository
  fastify.post<{ Params: { projectId: string } }>(
    '/api/v1/projects/:projectId/repositories',
    {
      preHandler: [requireProjectAccess],
      schema: {
        description: 'Associate a repository with a project workspace',
        tags: ['Projects'],
        params: {
          type: 'object',
          properties: {
            projectId: { type: 'string' },
          },
          required: ['projectId'],
        },
        body: {
          type: 'object',
          properties: {
            repositoryId: { type: 'string' },
          },
          required: ['repositoryId'],
        },
      },
    },
    async (req, reply) => {
      const parseResult = AssociateRepositorySchema.safeParse(req.body);
      if (!parseResult.success) {
        throw new ValidationError('Invalid repository association payload', parseResult.error.issues);
      }

      const association = await repositoryService.associateRepository(
        req.params.projectId,
        parseResult.data.repositoryId,
        req.user!._id
      );

      return reply.code(201).send({ association });
    }
  );

  // GET /api/v1/projects/:projectId/repositories - List project repositories
  fastify.get<{ Params: { projectId: string } }>(
    '/api/v1/projects/:projectId/repositories',
    {
      preHandler: [requireProjectAccess],
      schema: {
        description: 'List all repositories associated with a project',
        tags: ['Projects'],
        params: {
          type: 'object',
          properties: {
            projectId: { type: 'string' },
          },
          required: ['projectId'],
        },
      },
    },
    async (req, reply) => {
      const repositories = await repositoryService.listProjectRepositories(req.params.projectId);
      return reply.code(200).send({ repositories });
    }
  );

  // DELETE /api/v1/projects/:projectId/repositories/:repositoryId - Disassociate repository
  fastify.delete<{ Params: { projectId: string; repositoryId: string } }>(
    '/api/v1/projects/:projectId/repositories/:repositoryId',
    {
      preHandler: [requireProjectAccess],
      schema: {
        description: 'Remove a repository association from a project',
        tags: ['Projects'],
        params: {
          type: 'object',
          properties: {
            projectId: { type: 'string' },
            repositoryId: { type: 'string' },
          },
          required: ['projectId', 'repositoryId'],
        },
      },
    },
    async (req, reply) => {
      await repositoryService.removeRepositoryAssociation(
        req.params.projectId,
        req.params.repositoryId,
        req.user!._id
      );
      return reply.code(200).send({ success: true, message: 'Repository disassociated' });
    }
  );
};
