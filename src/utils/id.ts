import crypto from 'crypto';

export type IdPrefix =
  | 'user'
  | 'proj'
  | 'repo'
  | 'inst'
  | 'agent'
  | 'exec'
  | 'cmd'
  | 'corr'
  | 'deliv'
  | 'evt'
  | 'audit';

export function generateId(prefix: IdPrefix): string {
  const random = crypto.randomBytes(8).toString('hex');
  return `${prefix}_${random}`;
}

export function generateCorrelationId(): string {
  return generateId('corr');
}
