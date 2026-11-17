import { FastifyPluginAsync } from 'fastify';
import { requireServiceAuth } from '../auth/serviceAuth.middleware.js';
import {
  RequestInstallationTokenSchema,
  AgentStatusEventSchema,
} from './internal.schemas.js';
import { installationService } from '../installations/installation.service.js';
import { repositoryService } from '../repositories/repository.service.js';
import { agentService } from '../agents/agent.service.js';
import { githubService } from '../github/github.service.js';
import { createAuditLog } from '../audit/audit.service.js';
import { ValidationError, NotFoundError, AuthorizationError } from '../../utils/errors.js';

export const internalRoutes: FastifyPluginAsync = async (fastify) => {
  // POST /internal/v1/github/installation-token - AOL credential issuance
  fastify.post(
    '/internal/v1/github/installation-token',
    {
      preHandler: [requireServiceAuth(['aol'])],
      schema: {
        description: 'Issue short-lived, repository-scoped GitHub installation token for AOL execution',
        tags: ['Internal'],
        headers: {
          type: 'object',
          properties: {
            'x-service-token': { type: 'string', description: 'AOL Service Token' },
          },
        },
        body: {
          type: 'object',
          properties: {
            installationId: { type: 'number' },
            repositoryId: { type: 'string' },
            executionId: { type: 'string' },
          },
          required: ['installationId', 'repositoryId', 'executionId'],
        },
        response: {
          200: {
            type: 'object',
            properties: {
              token: { type: 'string' },
              expiresAt: { type: 'string' },
            },
          },
        },
      },
    },
    async (req, reply) => {
      const parseResult = RequestInstallationTokenSchema.safeParse(req.body);
      if (!parseResult.success) {
        throw new ValidationError('Invalid credential issuance request', parseResult.error.issues);
      }

      const { installationId, repositoryId, executionId } = parseResult.data;

      // 1. Verify installation exists & is active
      const installation = await installationService.getInstallationByGithubId(installationId);
      if (!installation || installation.status !== 'active') {
        throw new AuthorizationError(
          `Installation ${installationId} is not active (status: ${installation?.status || 'missing'})`
        );
      }

      // 2. Verify repository exists & belongs to installation
      const repository = await repositoryService.getRepositoryById(repositoryId);
      if (!repository) {
        throw new NotFoundError(`Repository not found: ${repositoryId}`);
      }

      if (repository.installationId !== installationId) {
        throw new AuthorizationError(
          `Repository ${repository.fullName} does not belong to installation ${installationId}`
        );
      }

      // 3. Verify execution exists and is authorized for this repository
      const execution = await agentService.getExecution(executionId);
      if (!execution) {
        throw new NotFoundError(`Execution not found: ${executionId}`);
      }

      if (execution.repositoryId !== repository._id) {
        throw new AuthorizationError(
          `Execution ${executionId} is associated with repository ${execution.repositoryId}, not ${repository._id}`
        );
      }

      // 4. Generate scoped installation token
      const tokenResult = await githubService.getInstallationToken(installationId, [
        repository.githubRepositoryId,
      ]);

      // 5. Audit token issuance (NEVER log the token value!)
      await createAuditLog({
        serviceId: 'swarmdev-aol',
        action: 'ISSUED_INSTALLATION_TOKEN',
        resourceType: 'repository',
        resourceId: repository._id,
        metadata: {
          installationId,
          executionId,
          repositoryFullName: repository.fullName,
          expiresAt: tokenResult.expiresAt,
        },
      });

      return reply.code(200).send({
        token: tokenResult.token,
        expiresAt: tokenResult.expiresAt,
      });
    }
  );

  // POST /internal/v1/agent-events/status - Monitoring execution status update
  fastify.post(
    '/internal/v1/agent-events/status',
    {
      preHandler: [requireServiceAuth(['monitoring'])],
      schema: {
        description: 'Receive verified execution status transition from Monitoring service',
        tags: ['Internal'],
        headers: {
          type: 'object',
          properties: {
            'x-service-token': { type: 'string', description: 'Monitoring Service Token' },
          },
        },
        body: {
          type: 'object',
          properties: {
            eventId: { type: 'string' },
            agentId: { type: 'string' },
            executionId: { type: 'string' },
            correlationId: { type: 'string' },
            status: {
              type: 'string',
              enum: [
                'CREATED',
                'QUEUED',
                'PROVISIONING',
                'STARTING',
                'RUNNING',
                'COMPLETED',
                'FAILED',
                'CANCELLED',
                'TIMED_OUT',
              ],
            },
            timestamp: { type: 'string' },
            pullRequestUrl: { type: 'string' },
            pullRequestNumber: { type: 'number' },
            branchName: { type: 'string' },
            commitSha: { type: 'string' },
            failureReason: { type: 'string' },
            metadata: { type: 'object' },
          },
          required: ['eventId', 'agentId', 'executionId', 'correlationId', 'status', 'timestamp'],
        },
        response: {
          200: {
            type: 'object',
            properties: {
              success: { type: 'boolean' },
              agentId: { type: 'string' },
              executionId: { type: 'string' },
              status: { type: 'string' },
            },
          },
        },
      },
    },
    async (req, reply) => {
      const parseResult = AgentStatusEventSchema.safeParse(req.body);
      if (!parseResult.success) {
        throw new ValidationError('Invalid status event payload', parseResult.error.issues);
      }

      const updatedDoc = await agentService.updateStatusFromEvent(parseResult.data);

      return reply.code(200).send({
        success: true,
        agentId: updatedDoc.agentId,
        executionId: updatedDoc.executionId,
        status: updatedDoc.status,
      });
    }
  );
};
