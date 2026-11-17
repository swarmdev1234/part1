import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { FastifyInstance } from 'fastify';
import { buildApp } from '../../src/app.js';
import { setupTestDatabase, MockDb } from '../mocks/mockDb.js';
import { setupTestQueue } from '../mocks/mockQueue.js';
import { env } from '../../src/config/env.js';

describe('User Synchronization Integration Tests', () => {
  let app: FastifyInstance;
  let testDb: MockDb;

  beforeAll(async () => {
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

  it('rejects sync requests without service token', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/internal/v1/users/sync',
      payload: {
        githubId: 12345,
        githubUsername: 'octocat',
      },
    });

    expect(res.statusCode).toBe(401);
    const body = JSON.parse(res.payload);
    expect(body.code).toBe('AUTHENTICATION_ERROR');
  });

  it('rejects sync requests with invalid service token', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/internal/v1/users/sync',
      headers: {
        'x-service-token': 'wrong-token',
      },
      payload: {
        githubId: 12345,
        githubUsername: 'octocat',
      },
    });

    expect(res.statusCode).toBe(401);
  });

  it('successfully creates a new user via BFF sync', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/internal/v1/users/sync',
      headers: {
        'x-service-token': env.BFF_SERVICE_TOKEN,
      },
      payload: {
        githubId: 987654,
        githubUsername: 'dev-alice',
        displayName: 'Alice Developer',
        avatarUrl: 'https://avatars.githubusercontent.com/u/987654',
        email: 'alice@example.com',
      },
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.payload);
    expect(body.user).toBeDefined();
    expect(body.user.githubId).toBe(987654);
    expect(body.user.githubUsername).toBe('dev-alice');
    expect(body.user.displayName).toBe('Alice Developer');
    expect(body.user._id).toMatch(/^user_/);
  });

  it('updates existing user on subsequent syncs keeping same internal ID', async () => {
    // Initial sync
    const res1 = await app.inject({
      method: 'POST',
      url: '/internal/v1/users/sync',
      headers: {
        'x-service-token': env.BFF_SERVICE_TOKEN,
      },
      payload: {
        githubId: 112233,
        githubUsername: 'bob-smith',
        displayName: 'Bob S',
      },
    });
    const user1 = JSON.parse(res1.payload).user;

    // Second sync with updated username and email
    const res2 = await app.inject({
      method: 'POST',
      url: '/internal/v1/users/sync',
      headers: {
        'x-service-token': env.BFF_SERVICE_TOKEN,
      },
      payload: {
        githubId: 112233,
        githubUsername: 'bob-smith-updated',
        displayName: 'Bob Smith',
        email: 'bob@example.com',
      },
    });
    const user2 = JSON.parse(res2.payload).user;

    expect(user2._id).toBe(user1._id); // Same ID
    expect(user2.githubUsername).toBe('bob-smith-updated');
    expect(user2.email).toBe('bob@example.com');
  });
});
