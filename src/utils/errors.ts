export abstract class AppError extends Error {
  abstract readonly statusCode: number;
  abstract readonly code: string;
  readonly details?: unknown;

  constructor(message: string, details?: unknown) {
    super(message);
    this.name = this.constructor.name;
    this.details = details;
    Error.captureStackTrace(this, this.constructor);
  }
}

export class ValidationError extends AppError {
  readonly statusCode = 400;
  readonly code = 'VALIDATION_ERROR';
}

export class AuthenticationError extends AppError {
  readonly statusCode = 401;
  readonly code = 'AUTHENTICATION_ERROR';
}

export class AuthorizationError extends AppError {
  readonly statusCode = 403;
  readonly code = 'AUTHORIZATION_ERROR';
}

export class NotFoundError extends AppError {
  readonly statusCode = 404;
  readonly code = 'RESOURCE_NOT_FOUND';
}

export class ConflictError extends AppError {
  readonly statusCode = 409;
  readonly code = 'CONFLICT_ERROR';
}

export class DuplicateRequestError extends AppError {
  readonly statusCode = 409;
  readonly code = 'DUPLICATE_REQUEST';
}

export class InvalidStateTransitionError extends AppError {
  readonly statusCode = 400;
  readonly code = 'INVALID_STATE_TRANSITION';
}

export class GitHubApiError extends AppError {
  readonly statusCode = 502;
  readonly code = 'GITHUB_API_ERROR';
}

export class QueueError extends AppError {
  readonly statusCode = 500;
  readonly code = 'QUEUE_ERROR';
}

export class DatabaseError extends AppError {
  readonly statusCode = 500;
  readonly code = 'DATABASE_ERROR';
}
