import {
  getInstallationsCollection,
  getRepositoriesCollection,
} from '../../database/connection.js';
import {
  InstallationDoc,
  RepositoryDoc,
  InstallationStatus,
  RepositorySelection,
} from '../../database/models/types.js';
import { generateId } from '../../utils/id.js';
import { githubService } from '../github/github.service.js';
import { createAuditLog } from '../audit/audit.service.js';

export class InstallationService {
  /**
   * Save or update an installation record (e.g. from webhook)
   */
  async upsertInstallation(params: {
    githubInstallationId: number;
    accountLogin: string;
    accountType: 'User' | 'Organization';
    accountId: number;
    status: InstallationStatus;
    repositorySelection: RepositorySelection;
    createdByUserId?: string | null;
  }): Promise<InstallationDoc> {
    const collection = getInstallationsCollection();
    const now = new Date().toISOString();

    const existing = await collection.findOne({
      githubInstallationId: params.githubInstallationId,
    });

    if (existing) {
      await collection.updateOne(
        { _id: existing._id },
        {
          $set: {
            accountLogin: params.accountLogin,
            accountType: params.accountType,
            accountId: params.accountId,
            status: params.status,
            repositorySelection: params.repositorySelection,
            updatedAt: now,
            ...(params.createdByUserId ? { createdByUserId: params.createdByUserId } : {}),
          },
        }
      );
      return (await collection.findOne({ _id: existing._id }))!;
    }

    const newDoc: InstallationDoc = {
      _id: generateId('inst'),
      githubInstallationId: params.githubInstallationId,
      accountLogin: params.accountLogin,
      accountType: params.accountType,
      accountId: params.accountId,
      createdByUserId: params.createdByUserId || null,
      status: params.status,
      repositorySelection: params.repositorySelection,
      createdAt: now,
      updatedAt: now,
    };

    await collection.insertOne(newDoc);
    return newDoc;
  }

  /**
   * Update installation status (suspend, unsuspend, delete)
   */
  async updateStatus(
    githubInstallationId: number,
    status: InstallationStatus
  ): Promise<InstallationDoc | null> {
    const collection = getInstallationsCollection();
    const now = new Date().toISOString();

    await collection.updateOne(
      { githubInstallationId },
      { $set: { status, updatedAt: now } }
    );

    const doc = await collection.findOne({ githubInstallationId });
    if (doc) {
      await createAuditLog({
        serviceId: 'swarmdev-core',
        action: `INSTALLATION_${status.toUpperCase()}`,
        resourceType: 'installation',
        resourceId: doc._id,
        metadata: { githubInstallationId, status },
      });
    }
    return doc;
  }

  /**
   * Synchronize repositories accessible to an installation
   */
  async syncInstallationRepositories(githubInstallationId: number): Promise<RepositoryDoc[]> {
    const installation = await this.getInstallationByGithubId(githubInstallationId);
    if (!installation || installation.status !== 'active') {
      return [];
    }

    const reposFromGithub = await githubService.listInstallationRepositories(githubInstallationId);
    const reposCollection = getRepositoriesCollection();
    const now = new Date().toISOString();
    const syncedDocs: RepositoryDoc[] = [];

    for (const ghRepo of reposFromGithub) {
      const existing = await reposCollection.findOne({ githubRepositoryId: ghRepo.id });
      if (existing) {
        await reposCollection.updateOne(
          { _id: existing._id },
          {
            $set: {
              owner: ghRepo.owner,
              name: ghRepo.name,
              fullName: ghRepo.fullName,
              defaultBranch: ghRepo.defaultBranch,
              installationId: githubInstallationId,
              private: ghRepo.private,
              updatedAt: now,
            },
          }
        );
        syncedDocs.push((await reposCollection.findOne({ _id: existing._id }))!);
      } else {
        const newRepo: RepositoryDoc = {
          _id: generateId('repo'),
          githubRepositoryId: ghRepo.id,
          owner: ghRepo.owner,
          name: ghRepo.name,
          fullName: ghRepo.fullName,
          defaultBranch: ghRepo.defaultBranch,
          installationId: githubInstallationId,
          private: ghRepo.private,
          createdAt: now,
          updatedAt: now,
        };
        await reposCollection.insertOne(newRepo);
        syncedDocs.push(newRepo);
      }
    }

    return syncedDocs;
  }

  /**
   * Add specific repositories (from installation_repositories.added webhook)
   */
  async addRepositories(
    githubInstallationId: number,
    repos: Array<{ id: number; name: string; full_name: string; private: boolean }>
  ): Promise<void> {
    const reposCollection = getRepositoriesCollection();
    const now = new Date().toISOString();

    for (const r of repos) {
      const parts = r.full_name.split('/');
      const owner = parts[0] || '';
      const existing = await reposCollection.findOne({ githubRepositoryId: r.id });
      if (!existing) {
        await reposCollection.insertOne({
          _id: generateId('repo'),
          githubRepositoryId: r.id,
          owner,
          name: r.name,
          fullName: r.full_name,
          defaultBranch: 'main',
          installationId: githubInstallationId,
          private: r.private,
          createdAt: now,
          updatedAt: now,
        });
      }
    }
  }

  /**
   * Remove specific repositories (from installation_repositories.removed webhook)
   */
  async removeRepositories(
    githubInstallationId: number,
    repoIds: number[]
  ): Promise<void> {
    const reposCollection = getRepositoriesCollection();
    await reposCollection.deleteMany({
      installationId: githubInstallationId,
      githubRepositoryId: { $in: repoIds },
    });
  }

  async listInstallations(): Promise<InstallationDoc[]> {
    return getInstallationsCollection().find({ status: { $ne: 'deleted' } }).toArray();
  }

  async getInstallationByGithubId(githubInstallationId: number): Promise<InstallationDoc | null> {
    return getInstallationsCollection().findOne({ githubInstallationId });
  }

  async getInstallationById(id: string): Promise<InstallationDoc | null> {
    return getInstallationsCollection().findOne({ _id: id });
  }
}

export const installationService = new InstallationService();
