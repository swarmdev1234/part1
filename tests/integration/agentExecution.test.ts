import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { FastifyInstance } from 'fastify';
import { buildApp } from '../../src/app.js';
import { setupTestDatabase, MockDb } from '../mocks/mockDb.js';
import { setupTestQueue, MockBullQueue } from '../mocks/mockQueue.js';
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

describe('Agent Execution Creation and Cancellation', () => {
  let app: FastifyInstance;
  let testDb: MockDb;
  let testQueue: MockBullQueue;

  let testUserId: string;
  let testProjectId: string;
  let testRepoId: string;
  const installationId = 88888;

  beforeAll(async () => {
    testDb = setupTestDatabase();
    testQueue = setupTestQueue();
    app = await buildApp();
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    testDb.clearAll();
    testQueue.clear();

    // 1. Seed user
    testUserId = generateId('user');
    await getUsersCollection().insertOne({
      _id: testUserId,
      githubId: 20002,
      githubUsername: 'agent-tester',
      displayName: 'Agent Tester',
      avatarUrl: '',
      email: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    // 2. Seed project
    testProjectId = generateId('proj');
    await getProjectsCollection().insertOne({
      _id: testProjectId,
      name: 'Agent Test Project',
      description: '',
      ownerUserId: testUserId,
      members: [{ userId: testUserId, role: 'owner', addedAt: new Date().toISOString() }],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    // 3. Seed installation & repo
    await getInstallationsCollection().insertOne({
      _id: generateId('inst'),
      githubInstallationId: installationId,
      accountLogin: 'agent-org',
      accountType: 'Organization',
      accountId: 99999,
      createdByUserId: testUserId,
      status: 'active',
      repositorySelection: 'all',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    testRepoId = generateId('repo');
    await getRepositoriesCollection().insertOne({
      _id: testRepoId,
      githubRepositoryId: 44444,
      owner: 'agent-org',
      name: 'target-repo',
      fullName: 'agent-org/target-repo',
      defaultBranch: 'main',
      installationId,
      private: true,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    // 4. Associate repo with project
    await getProjectRepositoriesCollection().insertOne({
      _id: generateId('repo'),
      projectId: testProjectId,
      repositoryId: testRepoId,
      addedByUserId: testUserId,
      createdAt: new Date().toISOString(),
    });
  });

  it('creates an agent execution and dispatches CREATE_AGENT command to BullMQ', async () => {
    const res = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${testProjectId}/agents`,
      headers: {
        'x-service-token': env.BFF_SERVICE_TOKEN,
        'x-user-id': testUserId,
      },
      payload: {
        repositoryId: testRepoId,
        task: {
          type: 'GITHUB_ISSUE',
          issueNumber: 42,
          description: 'Fix the memory leak in connection pool',
        },
        git: {
          baseBranch: 'main',
        },
        agentConfig: {
          provider: 'anthropic',
          model: 'claude-3-7-sonnet',
        },
        execution: {
          timeoutSeconds: 1800,
          cpuLimit: '2',
          memoryLimit: '4Gi',
        },
      },
    });

    expect(res.statusCode).toBe(202);
    const body = JSON.parse(res.payload);
    expect(body.agentId).toMatch(/^agent_/);
    expect(body.executionId).toMatch(/^exec_/);
    expect(body.commandId).toMatch(/^cmd_/);
    expect(body.correlationId).toMatch(/^corr_/);
    expect(body.status).toBe('QUEUED');

    // Verify MongoDB persistence
    const savedExecution = await getAgentExecutionsCollection().findOne({
      agentId: body.agentId,
    });
    expect(savedExecution).toBeDefined();
    expect(savedExecution!.status).toBe('QUEUED');
    expect(savedExecution!.task.description).toBe('Fix the memory leak in connection pool');
    expect(savedExecution!.task.issueNumber).toBe(42);

    // Verify BullMQ command
    expect(testQueue.jobs.length).toBe(1);
    const job = testQueue.jobs[0];
    expect(job.name).toBe('CREATE_AGENT');
    expect(job.opts.jobId).toBe(body.commandId); // Deterministic deduplication
    expect(job.data.commandType).toBe('CREATE_AGENT');
    expect(job.data.repository.fullName).toBe('agent-org/target-repo');
    expect(job.data.repository.installationId).toBe(installationId);

    // SECURITY CHECK: Verify NO secrets in queue command
    const jsonStr = JSON.stringify(job.data);
    expect(jsonStr).not.toContain('token');
    expect(jsonStr).not.toContain('privateKey');
    expect(jsonStr).not.toContain('secret');
  });

  it('retrieves agent execution details by agentId', async () => {
    // Create execution first
    const createRes = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${testProjectId}/agents`,
      headers: {
        'x-service-token': env.BFF_SERVICE_TOKEN,
        'x-user-id': testUserId,
      },
      payload: {
        repositoryId: testRepoId,
        task: {
          type: 'PROMPT',
          description: 'Implement dark mode',
        },
      },
    });
    const agentId = JSON.parse(createRes.payload).agentId;

    // Fetch details
    const getRes = await app.inject({
      method: 'GET',
      url: `/api/v1/agents/${agentId}`,
      headers: {
        'x-service-token': env.BFF_SERVICE_TOKEN,
        'x-user-id': testUserId,
      },
    });

    expect(getRes.statusCode).toBe(200);
    const details = JSON.parse(getRes.payload).execution;
    expect(details.agentId).toBe(agentId);
    expect(details.status).toBe('QUEUED');
  });

  it('requests agent cancellation and publishes CANCEL_AGENT command', async () => {
    // Create execution
    const createRes = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${testProjectId}/agents`,
      headers: {
        'x-service-token': env.BFF_SERVICE_TOKEN,
        'x-user-id': testUserId,
      },
      payload: {
        repositoryId: testRepoId,
        task: { type: 'PROMPT', description: 'Long running task' },
      },
    });
    const agentId = JSON.parse(createRes.payload).agentId;
    testQueue.clear();

    // Request cancellation
    const cancelRes = await app.inject({
      method: 'POST',
      url: `/api/v1/agents/${agentId}/cancel`,
      headers: {
        'x-service-token': env.BFF_SERVICE_TOKEN,
        'x-user-id': testUserId,
      },
      payload: { reason: 'User stopped execution' },
    });

    expect(cancelRes.statusCode).toBe(202);
    const cancelBody = JSON.parse(cancelRes.payload);
    expect(cancelBody.cancellationRequested).toBe(true);

    // Verify CANCEL_AGENT command in queue
    expect(testQueue.jobs.length).toBe(1);
    const cancelJob = testQueue.jobs[0];
    expect(cancelJob.name).toBe('CANCEL_AGENT');
    expect(cancelJob.data.commandType).toBe('CANCEL_AGENT');
    expect(cancelJob.data.agentId).toBe(agentId);

    // Verify DB record marked cancellationRequested
    const updated = await getAgentExecutionsCollection().findOne({ agentId });
    expect(updated!.cancellationRequested).toBe(true);
  });

  it('rejects cancelling an agent that has already completed', async () => {
    // Create execution
    const createRes = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${testProjectId}/agents`,
      headers: {
        'x-service-token': env.BFF_SERVICE_TOKEN,
        'x-user-id': testUserId,
      },
      payload: {
        repositoryId: testRepoId,
        task: { type: 'PROMPT', description: 'Quick task' },
      },
    });
    const agentId = JSON.parse(createRes.payload).agentId;

    // Simulate agent finished
    await getAgentExecutionsCollection().updateOne(
      { agentId },
      { $set: { status: 'COMPLETED' } }
    );

    // Attempt cancellation -> 409 Conflict
    const cancelRes = await app.inject({
      method: 'POST',
      url: `/api/v1/agents/${agentId}/cancel`,
      headers: {
        'x-service-token': env.BFF_SERVICE_TOKEN,
        'x-user-id': testUserId,
      },
      payload: {},
    });

    expect(cancelRes.statusCode).toBe(409);
  });
});
