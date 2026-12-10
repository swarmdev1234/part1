import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import crypto from 'crypto';
import { FastifyInstance } from 'fastify';
import { buildApp } from '../../src/app.js';
import { setupTestDatabase, MockDb } from '../mocks/mockDb.js';
import { setupTestQueue, MockBullQueue } from '../mocks/mockQueue.js';
import { env } from '../../src/config/env.js';
import {
  getInstallationsCollection,
  getRepositoriesCollection,
  getProjectRepositoriesCollection,
  getProjectsCollection,
  getAgentExecutionsCollection,
  getUsersCollection,
  getWebhookDeliveriesCollection,
} from '../../src/database/connection.js';

describe('GitHub Webhooks Integration Tests', () => {
  let app: FastifyInstance;
  let testDb: MockDb;
  let mockQueue: MockBullQueue;

  beforeAll(async () => {
    env.GITHUB_WEBHOOK_SECRET = 'test_webhook_secret_integration';
    testDb = setupTestDatabase();
    mockQueue = setupTestQueue();
    app = await buildApp();
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    testDb.clearAll();
    mockQueue.clear();
  });

  function signPayload(body: string): string {
    const hmac = crypto.createHmac('sha256', env.GITHUB_WEBHOOK_SECRET);
    hmac.update(body);
    return `sha256=${hmac.digest('hex')}`;
  }

  it('rejects webhooks with invalid or missing HMAC signature', async () => {
    const payload = JSON.stringify({ action: 'created' });

    const res = await app.inject({
      method: 'POST',
      url: '/webhooks/github',
      headers: {
        'content-type': 'application/json',
        'x-github-delivery': 'deliv-test-01',
        'x-github-event': 'installation',
        'x-hub-signature-256': 'sha256=invalid-signature',
      },
      payload,
    });

    expect(res.statusCode).toBe(401);
  });

  it('accepts and records a valid installation.created webhook', async () => {
    const eventPayload = {
      action: 'created',
      installation: {
        id: 123456,
        account: {
          login: 'swarm-org',
          id: 54321,
          type: 'Organization',
        },
        repository_selection: 'all',
      },
    };
    const bodyStr = JSON.stringify(eventPayload);
    const signature = signPayload(bodyStr);

    const res = await app.inject({
      method: 'POST',
      url: '/webhooks/github',
      headers: {
        'content-type': 'application/json',
        'x-github-delivery': 'deliv-test-02',
        'x-github-event': 'installation',
        'x-hub-signature-256': signature,
      },
      payload: bodyStr,
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.payload);
    expect(body.status).toBe('accepted');
    expect(body.deliveryId).toBe('deliv-test-02');

    // Wait a brief tick for setImmediate background processing
    await new Promise((r) => setTimeout(r, 50));

    // Verify webhook delivery record
    const delivery = await getWebhookDeliveriesCollection().findOne({
      deliveryId: 'deliv-test-02',
    });
    expect(delivery).toBeDefined();

    // Verify installation record created and linked to dedicated user
    const installation = await getInstallationsCollection().findOne({
      githubInstallationId: 123456,
    });
    expect(installation).toBeDefined();
    expect(installation!.accountLogin).toBe('swarm-org');
    expect(installation!.status).toBe('active');

    const user = await getUsersCollection().findOne({ githubId: 54321 });
    expect(user).toBeDefined();
    expect(user!.githubUsername).toBe('swarm-org');
    expect(installation!.createdByUserId).toBe(user!._id);
  });

  it('safely handles and ignores duplicate webhook deliveries', async () => {
    const eventPayload = {
      action: 'created',
      installation: {
        id: 123456,
        account: { login: 'swarm-org', id: 54321, type: 'Organization' },
      },
    };
    const bodyStr = JSON.stringify(eventPayload);
    const signature = signPayload(bodyStr);

    // Delivery 1
    const res1 = await app.inject({
      method: 'POST',
      url: '/webhooks/github',
      headers: {
        'content-type': 'application/json',
        'x-github-delivery': 'deliv-duplicate-01',
        'x-github-event': 'installation',
        'x-hub-signature-256': signature,
      },
      payload: bodyStr,
    });
    expect(res1.statusCode).toBe(200);
    expect(JSON.parse(res1.payload).status).toBe('accepted');

    // Delivery 2 with same delivery ID
    const res2 = await app.inject({
      method: 'POST',
      url: '/webhooks/github',
      headers: {
        'content-type': 'application/json',
        'x-github-delivery': 'deliv-duplicate-01',
        'x-github-event': 'installation',
        'x-hub-signature-256': signature,
      },
      payload: bodyStr,
    });
    expect(res2.statusCode).toBe(200);
    expect(JSON.parse(res2.payload).status).toBe('duplicate');
  });

  it('handles installation.suspend and installation.unsuspend', async () => {
    // 1. Initial installation
    await getInstallationsCollection().insertOne({
      _id: 'inst_test_3',
      githubInstallationId: 7890,
      accountLogin: 'suspend-test-org',
      accountType: 'Organization',
      accountId: 9988,
      createdByUserId: null,
      status: 'active',
      repositorySelection: 'all',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    // 2. Suspend event
    const suspendPayload = JSON.stringify({
      action: 'suspend',
      installation: { id: 7890 },
    });
    await app.inject({
      method: 'POST',
      url: '/webhooks/github',
      headers: {
        'content-type': 'application/json',
        'x-github-delivery': 'deliv-suspend-01',
        'x-github-event': 'installation',
        'x-hub-signature-256': signPayload(suspendPayload),
      },
      payload: suspendPayload,
    });

    await new Promise((r) => setTimeout(r, 50));
    let inst = await getInstallationsCollection().findOne({ githubInstallationId: 7890 });
    expect(inst!.status).toBe('suspended');

    // 3. Unsuspend event
    const unsuspendPayload = JSON.stringify({
      action: 'unsuspend',
      installation: { id: 7890 },
    });
    await app.inject({
      method: 'POST',
      url: '/webhooks/github',
      headers: {
        'content-type': 'application/json',
        'x-github-delivery': 'deliv-unsuspend-01',
        'x-github-event': 'installation',
        'x-hub-signature-256': signPayload(unsuspendPayload),
      },
      payload: unsuspendPayload,
    });

    await new Promise((r) => setTimeout(r, 50));
    inst = await getInstallationsCollection().findOne({ githubInstallationId: 7890 });
    expect(inst!.status).toBe('active');
  });

  it('enqueues CREATE_AGENT when an opened issue mentions @swarmdev', async () => {
    const now = new Date().toISOString();
    await getUsersCollection().insertOne({
      _id: 'user_wh_1',
      githubId: 999,
      githubUsername: 'Moksh333',
      displayName: 'Moksh',
      avatarUrl: '',
      email: null,
      createdAt: now,
      updatedAt: now,
    });
    await getInstallationsCollection().insertOne({
      _id: 'inst_wh_1',
      githubInstallationId: 191307420,
      accountLogin: 'Moksh333',
      accountType: 'User',
      accountId: 999,
      createdByUserId: 'user_wh_1',
      status: 'active',
      repositorySelection: 'selected',
      createdAt: now,
      updatedAt: now,
    });
    await getRepositoriesCollection().insertOne({
      _id: 'repo_wh_1',
      githubRepositoryId: 874740298,
      owner: 'Moksh333',
      name: 'mystery-message',
      fullName: 'Moksh333/mystery-message',
      defaultBranch: 'main',
      installationId: 191307420,
      private: true,
      createdAt: now,
      updatedAt: now,
    });
    await getProjectRepositoriesCollection().insertOne({
      _id: 'projrepo_wh_1',
      projectId: 'proj_wh_1',
      repositoryId: 'repo_wh_1',
      addedByUserId: 'user_wh_1',
      createdAt: now,
    });

    const issuePayload = JSON.stringify({
      action: 'opened',
      installation: { id: 191307420 },
      repository: { id: 874740298, full_name: 'Moksh333/mystery-message' },
      sender: { id: 999, login: 'Moksh333', type: 'User' },
      issue: {
        number: 7,
        title: '@swarmdev update my readme to look more professional',
        body: null,
        state: 'open',
        html_url: 'https://github.com/Moksh333/mystery-message/issues/7',
        labels: [],
        user: { login: 'Moksh333' },
      },
    });

    const res = await app.inject({
      method: 'POST',
      url: '/webhooks/github',
      headers: {
        'content-type': 'application/json',
        'x-github-delivery': 'deliv-issue-swarmdev-01',
        'x-github-event': 'issues',
        'x-hub-signature-256': signPayload(issuePayload),
      },
      payload: issuePayload,
    });

    expect(res.statusCode).toBe(200);
    await new Promise((r) => setTimeout(r, 80));

    expect(mockQueue.jobs).toHaveLength(1);
    expect(mockQueue.jobs[0].name).toBe('CREATE_AGENT');
    expect(mockQueue.jobs[0].data).toMatchObject({
      commandType: 'CREATE_AGENT',
      projectId: 'proj_wh_1',
      requestedBy: 'user_wh_1',
      task: {
        type: 'GITHUB_ISSUE',
        issueNumber: 7,
        description: 'update my readme to look more professional',
      },
    });

    const exec = await getAgentExecutionsCollection().findOne({ projectId: 'proj_wh_1' });
    expect(exec).toBeDefined();
    expect(exec!.status).toBe('QUEUED');
  });

  it('does not enqueue CREATE_AGENT for non-mention or status_changed issues events', async () => {
    const statusChangedPayload = JSON.stringify({
      action: 'status_changed',
      installation: { id: 191307420 },
      repository: { id: 874740298, full_name: 'Moksh333/mystery-message' },
      sender: { id: 999, login: 'Moksh333', type: 'User' },
      issue: {
        number: 7,
        title: '@swarmdev update my readme',
        body: null,
        state: 'open',
      },
    });

    const res = await app.inject({
      method: 'POST',
      url: '/webhooks/github',
      headers: {
        'content-type': 'application/json',
        'x-github-delivery': 'deliv-issue-status-01',
        'x-github-event': 'issues',
        'x-hub-signature-256': signPayload(statusChangedPayload),
      },
      payload: statusChangedPayload,
    });

    expect(res.statusCode).toBe(200);
    await new Promise((r) => setTimeout(r, 50));
    expect(mockQueue.jobs).toHaveLength(0);
  });

  it('auto-creates dedicated user, repository, and project link on @swarmdev issue when unlinked', async () => {
    const issuePayload = JSON.stringify({
      action: 'opened',
      installation: { id: 191418832 },
      repository: {
        id: 778899,
        name: 'portfolio',
        full_name: 'graniteviper/portfolio',
        default_branch: 'main',
        private: false,
        owner: {
          id: 139738254,
          login: 'graniteviper',
          type: 'User',
          avatar_url: 'https://avatars.githubusercontent.com/u/139738254',
        },
      },
      sender: {
        id: 139738254,
        login: 'graniteviper',
        type: 'User',
      },
      issue: {
        number: 10,
        title: '@swarmdev change color scheme to black crimson red',
        body: null,
        state: 'open',
        html_url: 'https://github.com/graniteviper/portfolio/issues/10',
        labels: [],
        user: { login: 'graniteviper' },
      },
    });

    const res = await app.inject({
      method: 'POST',
      url: '/webhooks/github',
      headers: {
        'content-type': 'application/json',
        'x-github-delivery': 'deliv-autolink-01',
        'x-github-event': 'issues',
        'x-hub-signature-256': signPayload(issuePayload),
      },
      payload: issuePayload,
    });

    expect(res.statusCode).toBe(200);
    await new Promise((r) => setTimeout(r, 80));

    const user = await getUsersCollection().findOne({ githubId: 139738254 });
    expect(user).toBeDefined();
    expect(user!.githubUsername).toBe('graniteviper');

    const repo = await getRepositoriesCollection().findOne({
      fullName: 'graniteviper/portfolio',
    });
    expect(repo).toBeDefined();

    const project = await getProjectsCollection().findOne({
      ownerUserId: user!._id,
      name: 'graniteviper/portfolio',
    });
    expect(project).toBeDefined();

    const link = await getProjectRepositoriesCollection().findOne({
      projectId: project!._id,
      repositoryId: repo!._id,
    });
    expect(link).toBeDefined();

    expect(mockQueue.jobs).toHaveLength(1);
    expect(mockQueue.jobs[0].data).toMatchObject({
      commandType: 'CREATE_AGENT',
      projectId: project!._id,
      requestedBy: user!._id,
      repository: {
        fullName: 'graniteviper/portfolio',
        installationId: 191418832,
      },
    });
  });
});
