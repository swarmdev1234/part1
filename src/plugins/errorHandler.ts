import { FastifyError, FastifyReply, FastifyRequest } from 'fastify';
import { AppError } from '../utils/errors.js';

export function errorHandler(error: FastifyError, req: FastifyRequest, reply: FastifyReply) {
  const correlationId =
    (req.headers['x-correlation-id'] as string) ||
    (req.id as string) ||
    `corr_${Date.now()}`;

  // Log error with correlationId
  if (error instanceof AppError && error.statusCode < 500) {
    req.log.warn({ err: error, correlationId }, error.message);
  } else {
    req.log.error({ err: error, correlationId }, error.message || 'Internal server error');
  }

  // Handle known domain AppErrors
  if (error instanceof AppError) {
    return reply.code(error.statusCode).send({
      statusCode: error.statusCode,
      error: getErrorTitle(error.statusCode),
      code: error.code,
      message: error.message,
      correlationId,
      details: error.details,
    });
  }

  // Handle Fastify schema validation errors
  if (error.validation) {
    return reply.code(400).send({
      statusCode: 400,
      error: 'Bad Request',
      code: 'VALIDATION_ERROR',
      message: 'Request schema validation failed',
      correlationId,
      details: error.validation,
    });
  }

  // Handle 404 from Fastify router
  if (error.statusCode === 404) {
    return reply.code(404).send({
      statusCode: 404,
      error: 'Not Found',
      code: 'RESOURCE_NOT_FOUND',
      message: error.message || 'Resource not found',
      correlationId,
    });
  }

  // Generic 500 Internal Server Error
  const statusCode = error.statusCode && error.statusCode >= 400 ? error.statusCode : 500;
  return reply.code(statusCode).send({
    statusCode,
    error: getErrorTitle(statusCode),
    code: 'INTERNAL_SERVER_ERROR',
    message: statusCode === 500 ? 'An internal server error occurred' : error.message,
    correlationId,
  });
}

function getErrorTitle(statusCode: number): string {
  switch (statusCode) {
    case 400:
      return 'Bad Request';
    case 401:
      return 'Unauthorized';
    case 403:
      return 'Forbidden';
    case 404:
      return 'Not Found';
    case 409:
      return 'Conflict';
    case 502:
      return 'Bad Gateway';
    case 503:
      return 'Service Unavailable';
    default:
      return 'Internal Server Error';
  }
}
