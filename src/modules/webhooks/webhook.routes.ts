import { FastifyPluginAsync } from 'fastify';
import { webhookService } from './webhook.service.js';
import { AuthenticationError, ValidationError } from '../../utils/errors.js';

export const webhookRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.post(
    '/webhooks/github',
    {
      config: {
        rawBody: true,
      },
      schema: {
        description: 'Receive and process incoming GitHub webhooks',
        tags: ['Webhooks'],
        headers: {
          type: 'object',
          properties: {
            'x-hub-signature-256': { type: 'string', description: 'HMAC SHA-256 webhook signature' },
            'x-github-delivery': { type: 'string', description: 'Unique GitHub delivery GUID' },
            'x-github-event': { type: 'string', description: 'GitHub event type' },
          },
          required: ['x-hub-signature-256', 'x-github-delivery', 'x-github-event'],
        },
        response: {
          200: {
            type: 'object',
            properties: {
              status: { type: 'string' },
              deliveryId: { type: 'string' },
              message: { type: 'string' },
            },
          },
        },
      },
    },
    async (req, reply) => {
      const signature = req.headers['x-hub-signature-256'] as string | undefined;
      const deliveryId = req.headers['x-github-delivery'] as string | undefined;
      const eventType = req.headers['x-github-event'] as string | undefined;

      if (!deliveryId || !eventType) {
        throw new ValidationError('Missing required X-GitHub-Delivery or X-GitHub-Event header');
      }

      // Fastify raw-body plugin sets req.rawBody
      const rawPayload = (req as any).rawBody || (typeof req.body === 'string' ? req.body : JSON.stringify(req.body));

      const isValid = webhookService.verifySignature(rawPayload, signature);
      if (!isValid) {
        throw new AuthenticationError('Invalid webhook signature');
      }

      const payload = typeof req.body === 'object' ? req.body : JSON.parse(rawPayload.toString());
      const installationId = payload.installation?.id;

      // Deduplicate delivery
      const { isDuplicate } = await webhookService.recordDelivery(
        deliveryId,
        eventType,
        installationId
      );

      if (isDuplicate) {
        return reply.code(200).send({
          status: 'duplicate',
          deliveryId,
          message: 'Webhook delivery already received and recorded',
        });
      }

      // Process event asynchronously without blocking the webhook response
      setImmediate(() => {
        webhookService.processEvent(deliveryId, eventType, payload).catch((err) => {
          req.log.error({ err, deliveryId, eventType }, 'Background webhook processing failed');
        });
      });

      return reply.code(200).send({
        status: 'accepted',
        deliveryId,
        message: 'Webhook received successfully',
      });
    }
  );
};
