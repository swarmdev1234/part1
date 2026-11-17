import { FastifyRequest, FastifyReply } from 'fastify';
import { env } from '../../config/env.js';
import { AuthenticationError } from '../../utils/errors.js';
import { getUsersCollection } from '../../database/connection.js';
import { UserDoc } from '../../database/models/types.js';

export type ServiceName = 'bff' | 'aol' | 'monitoring' | 'admin';

declare module 'fastify' {
  interface FastifyRequest {
    service?: {
      name: ServiceName;
    };
    user?: UserDoc;
  }
}

/**
 * Extract token from X-Service-Token header or Authorization: Bearer <token>
 */
function extractToken(req: FastifyRequest): string | null {
  const customHeader = req.headers['x-service-token'];
  if (typeof customHeader === 'string' && customHeader.trim()) {
    return customHeader.trim();
  }

  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    return authHeader.substring(7).trim();
  }

  return null;
}

/**
 * Middleware requiring specific internal service authentication
 */
export function requireServiceAuth(allowedServices: ServiceName[]) {
  return async (req: FastifyRequest, _reply: FastifyReply): Promise<void> => {
    const token = extractToken(req);

    if (!token) {
      throw new AuthenticationError('Missing service authentication credentials');
    }

    let authenticatedService: ServiceName | null = null;

    if (allowedServices.includes('bff') && token === env.BFF_SERVICE_TOKEN) {
      authenticatedService = 'bff';
    } else if (allowedServices.includes('aol') && token === env.AOL_SERVICE_TOKEN) {
      authenticatedService = 'aol';
    } else if (allowedServices.includes('monitoring') && token === env.MONITORING_SERVICE_TOKEN) {
      authenticatedService = 'monitoring';
    }

    if (!authenticatedService) {
      throw new AuthenticationError('Invalid or unauthorized service credentials');
    }

    req.service = { name: authenticatedService };
  };
}

/**
 * Middleware requiring user context forwarded from the BFF
 * BFF must provide valid BFF_SERVICE_TOKEN and X-User-Id header.
 */
export async function requireUserContext(req: FastifyRequest, _reply: FastifyReply): Promise<void> {
  // First ensure caller is the authenticated BFF
  const token = extractToken(req);
  if (!token || token !== env.BFF_SERVICE_TOKEN) {
    throw new AuthenticationError('Request must originate from authenticated BFF');
  }

  req.service = { name: 'bff' };

  const userIdHeader = req.headers['x-user-id'];
  if (!userIdHeader || typeof userIdHeader !== 'string') {
    throw new AuthenticationError('Missing X-User-Id header for user-scoped operation');
  }

  const usersCollection = getUsersCollection();
  // Support looking up either by internal _id or numeric GitHub ID
  const user = await usersCollection.findOne({
    $or: [
      { _id: userIdHeader },
      { githubId: isNaN(Number(userIdHeader)) ? -1 : Number(userIdHeader) },
    ],
  });

  if (!user) {
    throw new AuthenticationError(`User not found for identifier: ${userIdHeader}`);
  }

  req.user = user;
}
