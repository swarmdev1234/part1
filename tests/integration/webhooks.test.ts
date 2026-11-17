import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import crypto from 'crypto';
import { FastifyInstance } from 'fastify';
import { buildApp } from '../../src/app.js';
import { setupTestDatabase, MockDb } from '../mocks/mockDb.js';
import { setupTestQueue } from '../mocks/mockQueue.js';
import { env } from '../../src/config/env.js';
import {
  getInstallationsCollection,
  getWebhookDeliveriesCollection,
} from '../../src/database/connection.js';

describe('GitHub Webhooks Integration Tests', () => {
  let app: FastifyInstance;
  let testDb: MockDb;

  beforeAll(async () => {
    env.GITHUB_WEBHOOK_SECRET = 'test_webhook_secret_integration';
    testDb = setupTestDatabase();
    setupTestQueue();
    app = await buildApp();
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    testDb.clearAll();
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

    // Verify installation record created
    const installation = await getInstallationsCollection().findOne({
      githubInstallationId: 123456,
    });
    expect(installation).toBeDefined();
    expect(installation!.accountLogin).toBe('swarm-org');
    expect(installation!.status).toBe('active');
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
});
