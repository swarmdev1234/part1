import { FastifyPluginAsync } from 'fastify';
import { requireUserContext } from '../auth/serviceAuth.middleware.js';
import { requireProjectAccess } from '../auth/projectAuth.middleware.js';
import {
  CreateAgentExecutionSchema,
  CancelAgentExecutionSchema,
} from './agent.schemas.js';
import { agentService } from './agent.service.js';
import { projectService } from '../projects/project.service.js';
import { ValidationError, NotFoundError, AuthorizationError } from '../../utils/errors.js';

export const agentRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.addHook('preHandler', requireUserContext);

  // POST /api/v1/projects/:projectId/agents - Create agent execution
  fastify.post<{ Params: { projectId: string } }>(
    '/api/v1/projects/:projectId/agents',
    {
      preHandler: [requireProjectAccess],
      schema: {
        description: 'Create an agent execution request and dispatch CREATE_AGENT command to AOL',
        tags: ['Agents'],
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
            task: {
              type: 'object',
              properties: {
                type: {
                  type: 'string',
                  enum: ['GITHUB_ISSUE', 'PROMPT', 'CUSTOM', 'CUSTOM_TASK', 'PULL_REQUEST_REVIEW'],
                },
                issueNumber: { type: 'number' },
                title: { type: 'string' },
                description: { type: 'string' },
              },
              required: ['description'],
            },
            git: {
              type: 'object',
              properties: {
                baseBranch: { type: 'string' },
                targetBranch: { type: 'string' },
              },
            },
            agentConfig: {
              type: 'object',
              properties: {
                provider: { type: 'string' },
                model: { type: 'string' },
              },
            },
            execution: {
              type: 'object',
              properties: {
                timeoutSeconds: { type: 'number' },
                cpuLimit: { type: 'string' },
                memoryLimit: { type: 'string' },
                additionalInstructions: { type: 'string' },
              },
            },
          },
          required: ['repositoryId', 'task'],
        },
        response: {
          202: {
            type: 'object',
            properties: {
              agentId: { type: 'string' },
              executionId: { type: 'string' },
              commandId: { type: 'string' },
              correlationId: { type: 'string' },
              status: { type: 'string' },
              execution: { type: 'object', additionalProperties: true },
            },
          },
        },
      },
    },
    async (req, reply) => {
      const parseResult = CreateAgentExecutionSchema.safeParse(req.body);
      if (!parseResult.success) {
        throw new ValidationError('Invalid agent execution payload', parseResult.error.issues);
      }

      const execution = await agentService.createExecution(
        req.params.projectId,
        req.user!._id,
        parseResult.data,
        { createGithubIssue: true }
      );

      return reply.code(202).send({
        agentId: execution.agentId,
        executionId: execution.executionId,
        commandId: execution.commandId,
        correlationId: execution.correlationId,
        status: execution.status,
        execution,
      });
    }
  );

  // GET /api/v1/projects/:projectId/agents - List executions for project
  fastify.get<{ Params: { projectId: string } }>(
    '/api/v1/projects/:projectId/agents',
    {
      preHandler: [requireProjectAccess],
      schema: {
        description: 'List all agent executions for a project',
        tags: ['Agents'],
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
      const executions = await agentService.listProjectExecutions(req.params.projectId);
      return reply.code(200).send({ executions });
    }
  );

  // GET /api/v1/agents/:agentId - Get execution details
  fastify.get<{ Params: { agentId: string } }>(
    '/api/v1/agents/:agentId',
    {
      schema: {
        description: 'Get details of an agent execution',
        tags: ['Agents'],
        params: {
          type: 'object',
          properties: {
            agentId: { type: 'string' },
          },
          required: ['agentId'],
        },
      },
    },
    async (req, reply) => {
      const execution = await agentService.getExecution(req.params.agentId);
      if (!execution) {
        throw new NotFoundError(`Agent execution not found: ${req.params.agentId}`);
      }

      // Verify user has access to this project
      const project = await projectService.getProjectById(execution.projectId);
      if (!project) {
        throw new NotFoundError(`Associated project not found: ${execution.projectId}`);
      }

      const isOwner = project.ownerUserId === req.user!._id;
      const isMember = project.members.some((m) => m.userId === req.user!._id);
      if (!isOwner && !isMember) {
        throw new AuthorizationError('You do not have permission to view this execution');
      }

      return reply.code(200).send({ execution });
    }
  );

  // POST /api/v1/agents/:agentId/cancel - Request execution cancellation
  fastify.post<{ Params: { agentId: string } }>(
    '/api/v1/agents/:agentId/cancel',
    {
      schema: {
        description: 'Request cancellation of an active agent execution',
        tags: ['Agents'],
        params: {
          type: 'object',
          properties: {
            agentId: { type: 'string' },
          },
          required: ['agentId'],
        },
        body: {
          type: 'object',
          nullable: true,
          properties: {
            reason: { type: 'string' },
          },
        },
      },
    },
    async (req, reply) => {
      const execution = await agentService.getExecution(req.params.agentId);
      if (!execution) {
        throw new NotFoundError(`Agent execution not found: ${req.params.agentId}`);
      }

      // Verify user has access to this project
      const project = await projectService.getProjectById(execution.projectId);
      if (!project) {
        throw new NotFoundError(`Associated project not found: ${execution.projectId}`);
      }

      const isOwner = project.ownerUserId === req.user!._id;
      const isMember = project.members.some((m) => m.userId === req.user!._id);
      if (!isOwner && !isMember) {
        throw new AuthorizationError('You do not have permission to cancel this execution');
      }

      const parseResult = CancelAgentExecutionSchema.safeParse(req.body || {});
      const input = parseResult.success ? parseResult.data : undefined;

      const updated = await agentService.requestCancellation(
        execution.agentId,
        req.user!._id,
        input
      );

      return reply.code(202).send({
        agentId: updated.agentId,
        executionId: updated.executionId,
        status: updated.status,
        cancellationRequested: updated.cancellationRequested,
        message: 'Cancellation request dispatched to AOL',
      });
    }
  );
};
