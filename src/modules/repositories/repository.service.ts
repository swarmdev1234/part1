import {
  getRepositoriesCollection,
  getProjectRepositoriesCollection,
  getInstallationsCollection,
  getProjectsCollection,
} from '../../database/connection.js';
import {
  InstallationDoc,
  RepositoryDoc,
  ProjectRepositoryDoc,
  UserDoc,
} from '../../database/models/types.js';
import { generateId } from '../../utils/id.js';
import { NotFoundError, ConflictError, AuthorizationError } from '../../utils/errors.js';
import { createAuditLog } from '../audit/audit.service.js';
import { userService } from '../users/user.service.js';

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export class RepositoryService {
  async listInstallationsForUser(user: UserDoc): Promise<InstallationDoc[]> {
    return getInstallationsCollection()
      .find({
        status: 'active',
        $or: [
          { accountId: user.githubId },
          { createdByUserId: user._id },
          {
            accountLogin: { $regex: `^${escapeRegex(user.githubUsername)}$`, $options: 'i' },
          },
        ],
      })
      .toArray();
  }

  userOwnsInstallation(user: UserDoc, installation: InstallationDoc): boolean {
    if (installation.accountId === user.githubId) return true;
    if (installation.createdByUserId && installation.createdByUserId === user._id) return true;
    if (
      installation.accountLogin &&
      installation.accountLogin.toLowerCase() === user.githubUsername.toLowerCase()
    ) {
      return true;
    }
    return false;
  }

  /**
   * List repositories available to a specific user (only their active installations and projects)
   */
  async listAvailableRepositoriesForUser(user: UserDoc): Promise<RepositoryDoc[]> {
    const userInstallations = await this.listInstallationsForUser(user);
    const installationIds = userInstallations.map((i) => i.githubInstallationId);

    const userProjects = await getProjectsCollection()
      .find({ $or: [{ ownerUserId: user._id }, { 'members.userId': user._id }] })
      .toArray();
    const projectIds = userProjects.map((p) => p._id);

    const projectLinks =
      projectIds.length > 0
        ? await getProjectRepositoriesCollection()
            .find({ projectId: { $in: projectIds } })
            .toArray()
        : [];
    const linkedRepoIds = projectLinks.map((l) => l.repositoryId);

    if (installationIds.length === 0 && linkedRepoIds.length === 0) {
      return [];
    }

    return getRepositoriesCollection()
      .find({
        $or: [
          ...(installationIds.length > 0 ? [{ installationId: { $in: installationIds } }] : []),
          ...(linkedRepoIds.length > 0 ? [{ _id: { $in: linkedRepoIds } }] : []),
        ],
      })
      .toArray();
  }

  /**
   * List all repositories available from active installations
   */
  async listAvailableRepositories(user?: UserDoc): Promise<RepositoryDoc[]> {
    if (user) {
      return this.listAvailableRepositoriesForUser(user);
    }
    const activeInstallations = await getInstallationsCollection()
      .find({ status: 'active' })
      .toArray();

    const activeInstallationIds = activeInstallations.map((i) => i.githubInstallationId);

    return getRepositoriesCollection()
      .find({ installationId: { $in: activeInstallationIds } })
      .toArray();
  }

  /**
   * Get repository by internal ID or GitHub repository ID
   */
  async getRepositoryById(repositoryId: string): Promise<RepositoryDoc | null> {
    return getRepositoriesCollection().findOne({
      $or: [
        { _id: repositoryId },
        { githubRepositoryId: isNaN(Number(repositoryId)) ? -1 : Number(repositoryId) },
      ],
    });
  }

  /**
   * Associate a repository with a project
   */
  async associateRepository(
    projectId: string,
    repositoryId: string,
    userId: string
  ): Promise<ProjectRepositoryDoc> {
    const repo = await this.getRepositoryById(repositoryId);
    if (!repo) {
      throw new NotFoundError(`Repository not found: ${repositoryId}`);
    }

    // Verify installation is active
    const installation = await getInstallationsCollection().findOne({
      githubInstallationId: repo.installationId,
    });

    if (!installation || installation.status !== 'active') {
      throw new AuthorizationError(
        `Repository ${repo.fullName} belongs to an installation that is suspended or deleted`
      );
    }

    const user = await userService.getUserById(userId);
    if (user && !this.userOwnsInstallation(user, installation)) {
      throw new AuthorizationError(
        `You do not have permission to associate repository ${repo.fullName}`
      );
    }

    const projectReposCollection = getProjectRepositoriesCollection();
    const existing = await projectReposCollection.findOne({
      projectId,
      repositoryId: repo._id,
    });

    if (existing) {
      throw new ConflictError(
        `Repository ${repo.fullName} is already associated with project ${projectId}`
      );
    }

    const doc: ProjectRepositoryDoc = {
      _id: generateId('repo'),
      projectId,
      repositoryId: repo._id,
      addedByUserId: userId,
      createdAt: new Date().toISOString(),
    };

    await projectReposCollection.insertOne(doc);

    await createAuditLog({
      userId,
      serviceId: 'swarmdev-core',
      action: 'REPOSITORY_ASSOCIATED_WITH_PROJECT',
      resourceType: 'projectRepository',
      resourceId: doc._id,
      metadata: { projectId, repositoryId: repo._id, fullName: repo.fullName },
    });

    return doc;
  }

  /**
   * Remove a repository association from a project
   */
  async removeRepositoryAssociation(
    projectId: string,
    repositoryId: string,
    userId: string
  ): Promise<void> {
    const projectReposCollection = getProjectRepositoriesCollection();
    const existing = await projectReposCollection.findOne({
      projectId,
      repositoryId,
    });

    if (!existing) {
      throw new NotFoundError(
        `Repository association not found for project ${projectId} and repo ${repositoryId}`
      );
    }

    await projectReposCollection.deleteOne({ _id: existing._id });

    await createAuditLog({
      userId,
      serviceId: 'swarmdev-core',
      action: 'REPOSITORY_REMOVED_FROM_PROJECT',
      resourceType: 'projectRepository',
      resourceId: existing._id,
      metadata: { projectId, repositoryId },
    });
  }

  /**
   * List repositories associated with a project
   */
  async listProjectRepositories(projectId: string): Promise<RepositoryDoc[]> {
    const associations = await getProjectRepositoriesCollection()
      .find({ projectId })
      .toArray();

    if (associations.length === 0) {
      return [];
    }

    const repoIds = associations.map((a) => a.repositoryId);
    return getRepositoriesCollection()
      .find({ _id: { $in: repoIds } })
      .toArray();
  }

  /**
   * Check if a repository is associated with a project and belongs to an active installation
   */
  async verifyProjectRepositoryAccess(
    projectId: string,
    repositoryId: string
  ): Promise<{ repository: RepositoryDoc; installationId: number }> {
    const repo = await this.getRepositoryById(repositoryId);
    if (!repo) {
      throw new NotFoundError(`Repository not found: ${repositoryId}`);
    }

    const association = await getProjectRepositoriesCollection().findOne({
      projectId,
      repositoryId: repo._id,
    });

    if (!association) {
      throw new AuthorizationError(
        `Repository ${repo.fullName} is not associated with project ${projectId}`
      );
    }

    const installation = await getInstallationsCollection().findOne({
      githubInstallationId: repo.installationId,
    });

    if (!installation || installation.status !== 'active') {
      throw new AuthorizationError(
        `Repository ${repo.fullName} belongs to an installation that is not active (${installation?.status || 'missing'})`
      );
    }

    return { repository: repo, installationId: repo.installationId };
  }
}

export const repositoryService = new RepositoryService();
