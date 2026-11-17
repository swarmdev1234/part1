import { FastifyServerOptions } from 'fastify';
import { env } from '../config/env.js';

export const loggerConfig: FastifyServerOptions['logger'] = {
  level: env.LOG_LEVEL,
  redact: {
    paths: [
      'req.headers.authorization',
      'req.headers["x-service-token"]',
      'req.headers["x-hub-signature-256"]',
      'token',
      'installationToken',
      'privateKey',
      'secret',
      'password',
      '*.token',
      '*.privateKey',
      '*.secret',
    ],
    censor: '[REDACTED]',
  },
};
