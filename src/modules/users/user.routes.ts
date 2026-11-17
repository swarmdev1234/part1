import { FastifyPluginAsync } from 'fastify';
import { requireServiceAuth } from '../auth/serviceAuth.middleware.js';
import { SyncUserSchema } from './user.schemas.js';
import { userService } from './user.service.js';
import { ValidationError } from '../../utils/errors.js';

export const userRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.post(
    '/internal/v1/users/sync',
    {
      preHandler: [requireServiceAuth(['bff'])],
      schema: {
        description: 'Synchronize a verified GitHub user identity from the BFF',
        tags: ['Internal'],
        headers: {
          type: 'object',
          properties: {
            'x-service-token': { type: 'string', description: 'BFF Service Token' },
          },
        },
        body: {
          type: 'object',
          properties: {
            githubId: { type: 'number', description: 'GitHub numeric user ID' },
            githubUsername: { type: 'string', description: 'GitHub handle' },
            displayName: { type: 'string' },
            avatarUrl: { type: 'string' },
            email: { type: 'string', nullable: true },
          },
          required: ['githubId', 'githubUsername'],
        },
        response: {
          200: {
            type: 'object',
            properties: {
              user: {
                type: 'object',
                properties: {
                  _id: { type: 'string' },
                  githubId: { type: 'number' },
                  githubUsername: { type: 'string' },
                  displayName: { type: 'string' },
                  avatarUrl: { type: 'string' },
                  email: { type: 'string', nullable: true },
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
      const parseResult = SyncUserSchema.safeParse(req.body);
      if (!parseResult.success) {
        throw new ValidationError('Invalid user synchronization payload', parseResult.error.issues);
      }

      const user = await userService.syncUser(parseResult.data);
      return reply.code(200).send({ user });
    }
  );
};
