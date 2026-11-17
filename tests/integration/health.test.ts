import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { FastifyInstance } from 'fastify';
import { buildApp } from '../../src/app.js';
import { setupTestDatabase } from '../mocks/mockDb.js';
import { setupTestQueue } from '../mocks/mockQueue.js';

describe('Health & Probes Integration Tests', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    setupTestDatabase();
    setupTestQueue();
    app = await buildApp();
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it('GET /health returns 200 and healthy status', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/health',
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.payload);
    expect(body.status).toBe('healthy');
    expect(body.dependencies.mongodb.status).toBe('healthy');
    expect(body.dependencies.redis.status).toBe('healthy');
    expect(typeof body.uptime).toBe('number');
  });

  it('GET /health/live returns 200 alive', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/health/live',
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.payload);
    expect(body.status).toBe('alive');
  });

  it('GET /health/ready returns 200 ready', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/health/ready',
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.payload);
    expect(body.ready).toBe(true);
  });
});
