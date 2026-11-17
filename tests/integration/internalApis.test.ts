import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { FastifyInstance } from 'fastify';
import { buildApp } from '../../src/app.js';
import { setupTestDatabase, MockDb } from '../mocks/mockDb.js';
import { setupTestQueue } from '../mocks/mockQueue.js';
import { env } from '../../src/config/env.js';
import {
  getInstallationsCollection,
  getRepositoriesCollection,
  getAgentExecutionsCollection,
  getAuditLogsCollection,
} from '../../src/database/connection.js';
import { generateId } from '../../src/utils/id.js';

describe('Internal APIs (AOL and Monitoring)', () => {
  let app: FastifyInstance;
  let testDb: MockDb;

  const installationId = 33333;
  let repoId: string;
  let executionId: string;
  let agentId: string;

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

    // 1. Seed active installation
    await getInstallationsCollection().insertOne({
      _id: generateId('inst'),
      githubInstallationId: installationId,
      accountLogin: 'internal-org',
      accountType: 'Organization',
      accountId: 11111,
      createdByUserId: null,
      status: 'active',
      repositorySelection: 'all',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    // 2. Seed repository
    repoId = generateId('repo');
    await getRepositoriesCollection().insertOne({
      _id: repoId,
      githubRepositoryId: 55555,
      owner: 'internal-org',
      name: 'internal-repo',
      fullName: 'internal-org/internal-repo',
      defaultBranch: 'main',
      installationId,
      private: true,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    // 3. Seed agent execution
    agentId = generateId('agent');
    executionId = generateId('exec');
    await getAgentExecutionsCollection().insertOne({
      _id: executionId,
      agentId,
      executionId,
      projectId: 'proj_int_1',
      repositoryId: repoId,
      requestedBy: 'user_int_1',
      commandId: 'cmd_int_1',
      correlationId: 'corr_int_1',
      task: { type: 'PROMPT', description: 'Internal test' },
      git: { baseBranch: 'main', targetBranch: `swarmdev/${agentId}` },
      agentConfig: { provider: 'anthropic', model: 'claude-3-7-sonnet' },
      executionConfig: { timeoutSeconds: 1800, cpuLimit: '1', memoryLimit: '2Gi' },
      status: 'QUEUED',
      cancellationRequested: false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
  });

  describe('AOL Credential Issuance API', () => {
    it('rejects credential issuance without AOL service token', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/internal/v1/github/installation-token',
        payload: {
          installationId,
          repositoryId: repoId,
          executionId,
        },
      });

      expect(res.statusCode).toBe(401);
    });

    it('rejects credential issuance if called with BFF token instead of AOL token', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/internal/v1/github/installation-token',
        headers: {
          'x-service-token': env.BFF_SERVICE_TOKEN,
        },
        payload: {
          installationId,
          repositoryId: repoId,
          executionId,
        },
      });

      expect(res.statusCode).toBe(401);
    });

    it('successfully issues scoped token for authorized execution', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/internal/v1/github/installation-token',
        headers: {
          'x-service-token': env.AOL_SERVICE_TOKEN,
        },
        payload: {
          installationId,
          repositoryId: repoId,
          executionId,
        },
      });

      expect(res.statusCode).toBe(200);
      const body = JSON.parse(res.payload);
      expect(body.token).toBeDefined();
      expect(typeof body.token).toBe('string');
      expect(body.expiresAt).toBeDefined();

      // Check audit log
      const auditLog = await getAuditLogsCollection().findOne({
        action: 'ISSUED_INSTALLATION_TOKEN',
      });
      expect(auditLog).toBeDefined();
      expect(auditLog!.serviceId).toBe('swarmdev-aol');
    });

    it('rejects token issuance if execution belongs to a different repository', async () => {
      const otherRepoId = generateId('repo');
      await getRepositoriesCollection().insertOne({
        _id: otherRepoId,
        githubRepositoryId: 66666,
        owner: 'internal-org',
        name: 'other-repo',
        fullName: 'internal-org/other-repo',
        defaultBranch: 'main',
        installationId,
        private: true,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });

      const res = await app.inject({
        method: 'POST',
        url: '/internal/v1/github/installation-token',
        headers: {
          'x-service-token': env.AOL_SERVICE_TOKEN,
        },
        payload: {
          installationId,
          repositoryId: otherRepoId,
          executionId, // Associated with repoId, not otherRepoId
        },
      });

      expect(res.statusCode).toBe(403);
    });
  });

  describe('Monitoring Status Update API', () => {
    it('rejects status update without Monitoring service token', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/internal/v1/agent-events/status',
        payload: {
          eventId: 'evt_1',
          agentId,
          executionId,
          correlationId: 'corr_1',
          status: 'PROVISIONING',
          timestamp: new Date().toISOString(),
        },
      });

      expect(res.statusCode).toBe(401);
    });

    it('processes valid state transitions and updates timestamps and PR links', async () => {
      // 1. Transition: QUEUED -> PROVISIONING
      const res1 = await app.inject({
        method: 'POST',
        url: '/internal/v1/agent-events/status',
        headers: {
          'x-service-token': env.MONITORING_SERVICE_TOKEN,
        },
        payload: {
          eventId: 'evt_1',
          agentId,
          executionId,
          correlationId: 'corr_1',
          status: 'PROVISIONING',
          timestamp: new Date().toISOString(),
        },
      });
      expect(res1.statusCode).toBe(200);

      // 2. Transition: PROVISIONING -> STARTING
      await app.inject({
        method: 'POST',
        url: '/internal/v1/agent-events/status',
        headers: { 'x-service-token': env.MONITORING_SERVICE_TOKEN },
        payload: {
          eventId: 'evt_2',
          agentId,
          executionId,
          correlationId: 'corr_1',
          status: 'STARTING',
          timestamp: new Date().toISOString(),
        },
      });

      // 3. Transition: STARTING -> RUNNING
      const runTime = new Date().toISOString();
      const resRun = await app.inject({
        method: 'POST',
        url: '/internal/v1/agent-events/status',
        headers: { 'x-service-token': env.MONITORING_SERVICE_TOKEN },
        payload: {
          eventId: 'evt_3',
          agentId,
          executionId,
          correlationId: 'corr_1',
          status: 'RUNNING',
          timestamp: runTime,
        },
      });
      expect(resRun.statusCode).toBe(200);

      const runningDoc = await getAgentExecutionsCollection().findOne({ executionId });
      expect(runningDoc!.status).toBe('RUNNING');
      expect(runningDoc!.startedAt).toBeDefined();

      // 4. Transition: RUNNING -> COMPLETED with Pull Request details
      const completeTime = new Date().toISOString();
      const resComplete = await app.inject({
        method: 'POST',
        url: '/internal/v1/agent-events/status',
        headers: { 'x-service-token': env.MONITORING_SERVICE_TOKEN },
        payload: {
          eventId: 'evt_4',
          agentId,
          executionId,
          correlationId: 'corr_1',
          status: 'COMPLETED',
          timestamp: completeTime,
          pullRequestUrl: 'https://github.com/internal-org/internal-repo/pull/15',
          pullRequestNumber: 15,
          commitSha: 'c0ffee1234567890abcdef',
        },
      });
      expect(resComplete.statusCode).toBe(200);

      const completedDoc = await getAgentExecutionsCollection().findOne({ executionId });
      expect(completedDoc!.status).toBe('COMPLETED');
      expect(completedDoc!.completedAt).toBeDefined();
      expect(completedDoc!.pullRequestUrl).toBe(
        'https://github.com/internal-org/internal-repo/pull/15'
      );
      expect(completedDoc!.pullRequestNumber).toBe(15);
      expect(completedDoc!.commitSha).toBe('c0ffee1234567890abcdef');
    });

    it('rejects invalid state transition from terminal state', async () => {
      // Set to COMPLETED
      await getAgentExecutionsCollection().updateOne(
        { executionId },
        { $set: { status: 'COMPLETED' } }
      );

      // Attempt to move back to RUNNING -> 400
      const res = await app.inject({
        method: 'POST',
        url: '/internal/v1/agent-events/status',
        headers: { 'x-service-token': env.MONITORING_SERVICE_TOKEN },
        payload: {
          eventId: 'evt_invalid',
          agentId,
          executionId,
          correlationId: 'corr_1',
          status: 'RUNNING',
          timestamp: new Date().toISOString(),
        },
      });

      expect(res.statusCode).toBe(400);
      const body = JSON.parse(res.payload);
      expect(body.code).toBe('INVALID_STATE_TRANSITION');
    });
  });
});
