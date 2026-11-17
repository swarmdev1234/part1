import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { FastifyInstance } from 'fastify';
import { buildApp } from '../../src/app.js';
import { setupTestDatabase, MockDb } from '../mocks/mockDb.js';
import { setupTestQueue } from '../mocks/mockQueue.js';
import { env } from '../../src/config/env.js';
import {
  getUsersCollection,
  getProjectsCollection,
  getInstallationsCollection,
  getRepositoriesCollection,
  getProjectRepositoriesCollection,
  getAgentExecutionsCollection,
} from '../../src/database/connection.js';
import { generateId } from '../../src/utils/id.js';

describe('Security & Access Control Tests', () => {
  let app: FastifyInstance;
  let testDb: MockDb;

  let userAId: string;
  let userBId: string;
  let projectAId: string;
  let agentAId: string;

  beforeAll(async () => {
    testDb = setupTestDatabase();
    setupTestQueue();
    app = await buildApp();
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    testDb.clearAll();

    // Seed User A
    userAId = generateId('user');
    await getUsersCollection().insertOne({
      _id: userAId,
      githubId: 101,
      githubUsername: 'user-a',
      displayName: 'User A',
      avatarUrl: '',
      email: 'a@example.com',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    // Seed User B (Attacker / Unauthorized user)
    userBId = generateId('user');
    await getUsersCollection().insertOne({
      _id: userBId,
      githubId: 102,
      githubUsername: 'user-b',
      displayName: 'User B',
      avatarUrl: '',
      email: 'b@example.com',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    // Seed Project belonging strictly to User A
    projectAId = generateId('proj');
    await getProjectsCollection().insertOne({
      _id: projectAId,
      name: 'Private Project A',
      description: 'Secret project of User A',
      ownerUserId: userAId,
      members: [{ userId: userAId, role: 'owner', addedAt: new Date().toISOString() }],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    // Seed active installation and repo
    const instId = 9991;
    await getInstallationsCollection().insertOne({
      _id: generateId('inst'),
      githubInstallationId: instId,
      accountLogin: 'sec-org',
      accountType: 'Organization',
      accountId: 1122,
      createdByUserId: userAId,
      status: 'active',
      repositorySelection: 'all',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    const repoId = generateId('repo');
    await getRepositoriesCollection().insertOne({
      _id: repoId,
      githubRepositoryId: 99991,
      owner: 'sec-org',
      name: 'sec-repo',
      fullName: 'sec-org/sec-repo',
      defaultBranch: 'main',
      installationId: instId,
      private: true,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    await getProjectRepositoriesCollection().insertOne({
      _id: generateId('repo'),
      projectId: projectAId,
      repositoryId: repoId,
      addedByUserId: userAId,
      createdAt: new Date().toISOString(),
    });

    // Seed Agent Execution belonging to Project A
    agentAId = generateId('agent');
    await getAgentExecutionsCollection().insertOne({
      _id: generateId('exec'),
      agentId: agentAId,
      executionId: generateId('exec'),
      projectId: projectAId,
      repositoryId: repoId,
      requestedBy: userAId,
      commandId: generateId('cmd'),
      correlationId: generateId('corr'),
      task: { type: 'PROMPT', description: 'Secret task' },
      git: { baseBranch: 'main', targetBranch: `swarmdev/${agentAId}` },
      agentConfig: { provider: 'anthropic', model: 'claude-3-7-sonnet' },
      executionConfig: { timeoutSeconds: 1800, cpuLimit: '1', memoryLimit: '2Gi' },
      status: 'QUEUED',
      cancellationRequested: false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
  });

  it('prohibits User B from viewing User A project details (403 Forbidden)', async () => {
    const res = await app.inject({
      method: 'GET',
      url: `/api/v1/projects/${projectAId}`,
      headers: {
        'x-service-token': env.BFF_SERVICE_TOKEN,
        'x-user-id': userBId, // User B
      },
    });

    expect(res.statusCode).toBe(403);
    const body = JSON.parse(res.payload);
    expect(body.code).toBe('AUTHORIZATION_ERROR');
  });

  it('prohibits User B from deleting User A project (403 Forbidden)', async () => {
    const res = await app.inject({
      method: 'DELETE',
      url: `/api/v1/projects/${projectAId}`,
      headers: {
        'x-service-token': env.BFF_SERVICE_TOKEN,
        'x-user-id': userBId,
      },
    });

    expect(res.statusCode).toBe(403);
  });

  it('prohibits User B from viewing User A agent execution details (403 Forbidden)', async () => {
    const res = await app.inject({
      method: 'GET',
      url: `/api/v1/agents/${agentAId}`,
      headers: {
        'x-service-token': env.BFF_SERVICE_TOKEN,
        'x-user-id': userBId,
      },
    });

    expect(res.statusCode).toBe(403);
    const body = JSON.parse(res.payload);
    expect(body.code).toBe('AUTHORIZATION_ERROR');
  });

  it('prohibits User B from requesting cancellation of User A agent (403 Forbidden)', async () => {
    const res = await app.inject({
      method: 'POST',
      url: `/api/v1/agents/${agentAId}/cancel`,
      headers: {
        'x-service-token': env.BFF_SERVICE_TOKEN,
        'x-user-id': userBId,
      },
      payload: {},
    });

    expect(res.statusCode).toBe(403);
  });

  it('rejects forged user IDs that do not exist in database', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/projects',
      headers: {
        'x-service-token': env.BFF_SERVICE_TOKEN,
        'x-user-id': 'non_existent_fake_user_id',
      },
    });

    expect(res.statusCode).toBe(401);
  });
});
