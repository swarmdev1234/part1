import { MongoClient, Db, Collection } from 'mongodb';
import { env } from '../config/env.js';
import {
  UserDoc,
  ProjectDoc,
  InstallationDoc,
  RepositoryDoc,
  ProjectRepositoryDoc,
  AgentExecutionDoc,
  WebhookDeliveryDoc,
  AuditLogDoc,
} from './models/types.js';

let client: MongoClient | null = null;
let db: Db | null = null;

export async function connectMongo(customUri?: string, customDbName?: string): Promise<Db> {
  if (db && client) {
    return db;
  }

  const uri = customUri || env.MONGODB_URI;
  const dbName = customDbName || env.MONGODB_DB_NAME;

  client = new MongoClient(uri, {
    maxPoolSize: 20,
    minPoolSize: 2,
    serverSelectionTimeoutMS: 5000,
  });

  await client.connect();
  db = client.db(dbName);

  return db;
}

export function setMongoClient(customClient: MongoClient, customDb: Db): void {
  client = customClient;
  db = customDb;
}

export function getDb(): Db {
  if (!db) {
    throw new Error('Database not initialized. Call connectMongo() first.');
  }
  return db;
}

export function getClient(): MongoClient {
  if (!client) {
    throw new Error('MongoClient not initialized. Call connectMongo() first.');
  }
  return client;
}

export async function closeMongo(): Promise<void> {
  if (client) {
    await client.close();
    client = null;
    db = null;
  }
}

export async function checkMongoHealth(): Promise<{ status: 'healthy' | 'unhealthy'; error?: string }> {
  try {
    if (!db) {
      return { status: 'unhealthy', error: 'Database disconnected' };
    }
    await db.command({ ping: 1 });
    return { status: 'healthy' };
  } catch (err: unknown) {
    return {
      status: 'unhealthy',
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

// Typed collections helpers
export function getUsersCollection(): Collection<UserDoc> {
  return getDb().collection<UserDoc>('users');
}

export function getProjectsCollection(): Collection<ProjectDoc> {
  return getDb().collection<ProjectDoc>('projects');
}

export function getInstallationsCollection(): Collection<InstallationDoc> {
  return getDb().collection<InstallationDoc>('installations');
}

export function getRepositoriesCollection(): Collection<RepositoryDoc> {
  return getDb().collection<RepositoryDoc>('repositories');
}

export function getProjectRepositoriesCollection(): Collection<ProjectRepositoryDoc> {
  return getDb().collection<ProjectRepositoryDoc>('projectRepositories');
}

export function getAgentExecutionsCollection(): Collection<AgentExecutionDoc> {
  return getDb().collection<AgentExecutionDoc>('agentExecutions');
}

export function getWebhookDeliveriesCollection(): Collection<WebhookDeliveryDoc> {
  return getDb().collection<WebhookDeliveryDoc>('webhookDeliveries');
}

export function getAuditLogsCollection(): Collection<AuditLogDoc> {
  return getDb().collection<AuditLogDoc>('auditLogs');
}
