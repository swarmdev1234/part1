import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { FastifyInstance } from 'fastify';
import { buildApp } from '../../src/app.js';
import { setupTestDatabase, MockDb } from '../mocks/mockDb.js';
import { setupTestQueue } from '../mocks/mockQueue.js';
import { env } from '../../src/config/env.js';
import {
  getUsersCollection,
  getInstallationsCollection,
  getRepositoriesCollection,
} from '../../src/database/connection.js';
import { generateId } from '../../src/utils/id.js';

describe('Projects and Repositories Integration Tests', () => {
  let app: FastifyInstance;
  let testDb: MockDb;
  let testUserId: string;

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

    // Create a mock user
    testUserId = generateId('user');
    await getUsersCollection().insertOne({
      _id: testUserId,
      githubId: 10001,
      githubUsername: 'test-user',
      displayName: 'Test User',
      avatarUrl: 'https://example.com/avatar.png',
      email: 'test@example.com',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
  });

  it('rejects project creation when not called via BFF with user context', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/projects',
      payload: { name: 'My Project' },
    });
    expect(res.statusCode).toBe(401);
  });

  it('creates, lists and updates a project', async () => {
    // 1. Create Project
    const createRes = await app.inject({
      method: 'POST',
      url: '/api/v1/projects',
      headers: {
        'x-service-token': env.BFF_SERVICE_TOKEN,
        'x-user-id': testUserId,
      },
      payload: {
        name: 'Autonomous Web App',
        description: 'Building an app with swarm agents',
      },
    });

    expect(createRes.statusCode).toBe(201);
    const project = JSON.parse(createRes.payload).project;
    expect(project.name).toBe('Autonomous Web App');
    expect(project.ownerUserId).toBe(testUserId);

    // 2. List Projects
    const listRes = await app.inject({
      method: 'GET',
      url: '/api/v1/projects',
      headers: {
        'x-service-token': env.BFF_SERVICE_TOKEN,
        'x-user-id': testUserId,
      },
    });
    expect(listRes.statusCode).toBe(200);
    const projects = JSON.parse(listRes.payload).projects;
    expect(projects.length).toBe(1);
    expect(projects[0]._id).toBe(project._id);

    // 3. Update Project
    const updateRes = await app.inject({
      method: 'PATCH',
      url: `/api/v1/projects/${project._id}`,
      headers: {
        'x-service-token': env.BFF_SERVICE_TOKEN,
        'x-user-id': testUserId,
      },
      payload: {
        name: 'Autonomous Web App v2',
      },
    });
    expect(updateRes.statusCode).toBe(200);
    const updated = JSON.parse(updateRes.payload).project;
    expect(updated.name).toBe('Autonomous Web App v2');
  });

  it('associates and disassociates a repository with a project', async () => {
    // 1. Create project
    const createProjectRes = await app.inject({
      method: 'POST',
      url: '/api/v1/projects',
      headers: {
        'x-service-token': env.BFF_SERVICE_TOKEN,
        'x-user-id': testUserId,
      },
      payload: { name: 'Repo Test Project' },
    });
    const projectId = JSON.parse(createProjectRes.payload).project._id;

    // 2. Seed active installation and repository
    const installationId = 77777;
    await getInstallationsCollection().insertOne({
      _id: generateId('inst'),
      githubInstallationId: installationId,
      accountLogin: 'test-org',
      accountType: 'Organization',
      accountId: 88888,
      createdByUserId: testUserId,
      status: 'active',
      repositorySelection: 'all',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    const repoId = generateId('repo');
    await getRepositoriesCollection().insertOne({
      _id: repoId,
      githubRepositoryId: 99001,
      owner: 'test-org',
      name: 'swarm-repo',
      fullName: 'test-org/swarm-repo',
      defaultBranch: 'main',
      installationId,
      private: true,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    // 3. Associate repository with project
    const assocRes = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/repositories`,
      headers: {
        'x-service-token': env.BFF_SERVICE_TOKEN,
        'x-user-id': testUserId,
      },
      payload: { repositoryId: repoId },
    });
    expect(assocRes.statusCode).toBe(201);

    // 4. Duplicate association should be rejected (409)
    const duplicateRes = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/repositories`,
      headers: {
        'x-service-token': env.BFF_SERVICE_TOKEN,
        'x-user-id': testUserId,
      },
      payload: { repositoryId: repoId },
    });
    expect(duplicateRes.statusCode).toBe(409);

    // 5. List associated repositories
    const listReposRes = await app.inject({
      method: 'GET',
      url: `/api/v1/projects/${projectId}/repositories`,
      headers: {
        'x-service-token': env.BFF_SERVICE_TOKEN,
        'x-user-id': testUserId,
      },
    });
    expect(listReposRes.statusCode).toBe(200);
    const repos = JSON.parse(listReposRes.payload).repositories;
    expect(repos.length).toBe(1);
    expect(repos[0]._id).toBe(repoId);

    // 6. Disassociate repository
    const delRes = await app.inject({
      method: 'DELETE',
      url: `/api/v1/projects/${projectId}/repositories/${repoId}`,
      headers: {
        'x-service-token': env.BFF_SERVICE_TOKEN,
        'x-user-id': testUserId,
      },
    });
    expect(delRes.statusCode).toBe(200);
  });

  it('rejects repository association if installation is suspended', async () => {
    // 1. Create project
    const projRes = await app.inject({
      method: 'POST',
      url: '/api/v1/projects',
      headers: {
        'x-service-token': env.BFF_SERVICE_TOKEN,
        'x-user-id': testUserId,
      },
      payload: { name: 'Suspended Test' },
    });
    const projectId = JSON.parse(projRes.payload).project._id;

    // 2. Suspended installation
    const installationId = 55555;
    await getInstallationsCollection().insertOne({
      _id: generateId('inst'),
      githubInstallationId: installationId,
      accountLogin: 'suspended-org',
      accountType: 'Organization',
      accountId: 66666,
      createdByUserId: testUserId,
      status: 'suspended',
      repositorySelection: 'all',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    const repoId = generateId('repo');
    await getRepositoriesCollection().insertOne({
      _id: repoId,
      githubRepositoryId: 99002,
      owner: 'suspended-org',
      name: 'inactive-repo',
      fullName: 'suspended-org/inactive-repo',
      defaultBranch: 'main',
      installationId,
      private: true,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    // 3. Attempt association -> 403 Forbidden
    const assocRes = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/repositories`,
      headers: {
        'x-service-token': env.BFF_SERVICE_TOKEN,
        'x-user-id': testUserId,
      },
      payload: { repositoryId: repoId },
    });
    expect(assocRes.statusCode).toBe(403);
  });
});
