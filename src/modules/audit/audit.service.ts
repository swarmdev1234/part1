import { getAuditLogsCollection } from '../../database/connection.js';
import { generateId } from '../../utils/id.js';

export interface CreateAuditLogParams {
  userId?: string;
  serviceId: string;
  action: string;
  resourceType: string;
  resourceId: string;
  metadata?: Record<string, unknown>;
}

export async function createAuditLog(params: CreateAuditLogParams): Promise<void> {
  try {
    const collection = getAuditLogsCollection();
    await collection.insertOne({
      _id: generateId('audit'),
      userId: params.userId,
      serviceId: params.serviceId,
      action: params.action,
      resourceType: params.resourceType,
      resourceId: params.resourceId,
      metadata: params.metadata,
      timestamp: new Date().toISOString(),
    });
  } catch (err: unknown) {
    // Audit logging should not crash the request, but log an error
    console.error('Failed to create audit log entry:', err);
  }
}
