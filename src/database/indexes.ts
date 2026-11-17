import {
  getUsersCollection,
  getProjectsCollection,
  getInstallationsCollection,
  getRepositoriesCollection,
  getProjectRepositoriesCollection,
  getAgentExecutionsCollection,
  getWebhookDeliveriesCollection,
  getAuditLogsCollection,
} from './connection.js';

export async function createIndexes(): Promise<void> {
  const users = getUsersCollection();
  await users.createIndex({ githubId: 1 }, { unique: true });
  await users.createIndex({ githubUsername: 1 });

  const projects = getProjectsCollection();
  await projects.createIndex({ ownerUserId: 1 });
  await projects.createIndex({ 'members.userId': 1 });

  const installations = getInstallationsCollection();
  await installations.createIndex({ githubInstallationId: 1 }, { unique: true });
  await installations.createIndex({ status: 1 });
  await installations.createIndex({ accountLogin: 1 });

  const repositories = getRepositoriesCollection();
  await repositories.createIndex({ githubRepositoryId: 1 }, { unique: true });
  await repositories.createIndex({ installationId: 1 });
  await repositories.createIndex({ fullName: 1 });

  const projectRepositories = getProjectRepositoriesCollection();
  await projectRepositories.createIndex({ projectId: 1, repositoryId: 1 }, { unique: true });
  await projectRepositories.createIndex({ projectId: 1 });
  await projectRepositories.createIndex({ repositoryId: 1 });

  const agentExecutions = getAgentExecutionsCollection();
  await agentExecutions.createIndex({ agentId: 1 }, { unique: true });
  await agentExecutions.createIndex({ executionId: 1 }, { unique: true });
  await agentExecutions.createIndex({ projectId: 1 });
  await agentExecutions.createIndex({ repositoryId: 1 });
  await agentExecutions.createIndex({ status: 1 });
  await agentExecutions.createIndex({ commandId: 1 });
  await agentExecutions.createIndex({ correlationId: 1 });

  const webhookDeliveries = getWebhookDeliveriesCollection();
  await webhookDeliveries.createIndex({ deliveryId: 1 }, { unique: true });
  await webhookDeliveries.createIndex({ eventType: 1 });
  await webhookDeliveries.createIndex({ status: 1 });
  await webhookDeliveries.createIndex({ receivedAt: -1 });

  const auditLogs = getAuditLogsCollection();
  await auditLogs.createIndex({ timestamp: -1 });
  await auditLogs.createIndex({ action: 1 });
  await auditLogs.createIndex({ resourceType: 1, resourceId: 1 });
  await auditLogs.createIndex({ serviceId: 1 });
  await auditLogs.createIndex({ userId: 1 });
}
