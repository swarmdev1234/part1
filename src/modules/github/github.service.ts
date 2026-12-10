import { Octokit } from '@octokit/rest';
import { createAppAuth } from '@octokit/auth-app';
import { env } from '../../config/env.js';
import { GitHubApiError } from '../../utils/errors.js';
import {
  GitHubRepositoryMetadata,
  GitHubBranchInfo,
  GitHubIssueInfo,
  InstallationTokenResult,
} from './github.types.js';

interface CachedToken {
  token: string;
  expiresAt: Date;
}

export class GitHubService {
  private appOctokit: Octokit | null = null;
  private tokenCache = new Map<string, CachedToken>();

  constructor() {
    this.initAppClient();
  }

  private initAppClient(): void {
    if (env.GITHUB_MOCK_MODE || !env.GITHUB_APP_ID || !env.GITHUB_APP_PRIVATE_KEY) {
      return;
    }

    try {
      // Handle unescaped newlines in environment variable
      const privateKey = env.GITHUB_APP_PRIVATE_KEY.replace(/\\n/g, '\n');

      this.appOctokit = new Octokit({
        authStrategy: createAppAuth,
        auth: {
          appId: env.GITHUB_APP_ID,
          privateKey,
        },
      });
    } catch (err: unknown) {
      console.warn('Failed to initialize GitHub App Octokit client. Mock mode will be used.', err);
      this.appOctokit = null;
    }
  }

  public isMockMode(): boolean {
    return env.GITHUB_MOCK_MODE || !this.appOctokit;
  }

  /**
   * Get an installation-authenticated Octokit client
   */
  public async getInstallationOctokit(installationId: number): Promise<Octokit> {
    const tokenResult = await this.getInstallationToken(installationId);
    return new Octokit({ auth: tokenResult.token });
  }

  /**
   * Generate an installation access token, scoped to repositories if provided
   */
  public async getInstallationToken(
    installationId: number,
    repositoryIds?: number[]
  ): Promise<InstallationTokenResult> {
    const cacheKey = `${installationId}_${repositoryIds ? repositoryIds.sort().join(',') : 'all'}`;
    const cached = this.tokenCache.get(cacheKey);

    // Reuse token if it has at least 5 minutes before expiration
    if (cached && cached.expiresAt.getTime() - Date.now() > 5 * 60 * 1000) {
      return {
        token: cached.token,
        expiresAt: cached.expiresAt.toISOString(),
      };
    }

    if (this.isMockMode()) {
      const expiresAt = new Date(Date.now() + 60 * 60 * 1000); // 1 hour
      const mockToken = `mock_ghs_${Buffer.from(`inst_${installationId}_${Date.now()}`).toString('base64url')}`;
      this.tokenCache.set(cacheKey, { token: mockToken, expiresAt });
      return {
        token: mockToken,
        expiresAt: expiresAt.toISOString(),
      };
    }

    try {
      const response = await this.appOctokit!.apps.createInstallationAccessToken({
        installation_id: installationId,
        repository_ids: repositoryIds,
        permissions: {
          contents: 'write',
          pull_requests: 'write',
          issues: 'read',
          metadata: 'read',
        },
      });

      const expiresAt = new Date(response.data.expires_at);
      this.tokenCache.set(cacheKey, {
        token: response.data.token,
        expiresAt,
      });

      return {
        token: response.data.token,
        expiresAt: expiresAt.toISOString(),
        permissions: response.data.permissions as Record<string, string>,
      };
    } catch (err: unknown) {
      throw new GitHubApiError(
        `Failed to generate installation access token for installation ${installationId}: ${
          err instanceof Error ? err.message : String(err)
        }`
      );
    }
  }

  /**
   * List repositories accessible to an installation
   */
  public async listInstallationRepositories(
    installationId: number
  ): Promise<GitHubRepositoryMetadata[]> {
    if (this.isMockMode()) {
      return [
        {
          id: 100001,
          name: 'example-repo',
          fullName: 'example-org/example-repo',
          owner: 'example-org',
          defaultBranch: 'main',
          private: true,
          description: 'Mock repository for SwarmDev testing',
          htmlUrl: 'https://github.com/example-org/example-repo',
          cloneUrl: 'https://github.com/example-org/example-repo.git',
        },
        {
          id: 100002,
          name: 'core-api',
          fullName: 'example-org/core-api',
          owner: 'example-org',
          defaultBranch: 'master',
          private: false,
          description: 'Core API repository',
          htmlUrl: 'https://github.com/example-org/core-api',
          cloneUrl: 'https://github.com/example-org/core-api.git',
        },
      ];
    }

    try {
      const octokit = await this.getInstallationOctokit(installationId);
      const response = await octokit.apps.listReposAccessibleToInstallation({
        per_page: 100,
      });

      return response.data.repositories.map((repo) => ({
        id: repo.id,
        name: repo.name,
        fullName: repo.full_name,
        owner: repo.owner.login,
        defaultBranch: repo.default_branch,
        private: repo.private,
        description: repo.description,
        htmlUrl: repo.html_url,
        cloneUrl: repo.clone_url,
      }));
    } catch (err: unknown) {
      throw new GitHubApiError(
        `Failed to list repositories for installation ${installationId}: ${
          err instanceof Error ? err.message : String(err)
        }`
      );
    }
  }

  /**
   * Fetch repository metadata
   */
  public async getRepositoryMetadata(
    installationId: number,
    owner: string,
    repo: string
  ): Promise<GitHubRepositoryMetadata> {
    if (this.isMockMode()) {
      return {
        id: 100001,
        name: repo,
        fullName: `${owner}/${repo}`,
        owner,
        defaultBranch: 'main',
        private: true,
        description: 'Mock repository description',
        htmlUrl: `https://github.com/${owner}/${repo}`,
        cloneUrl: `https://github.com/${owner}/${repo}.git`,
      };
    }

    try {
      const octokit = await this.getInstallationOctokit(installationId);
      const response = await octokit.repos.get({ owner, repo });
      const data = response.data;

      return {
        id: data.id,
        name: data.name,
        fullName: data.full_name,
        owner: data.owner.login,
        defaultBranch: data.default_branch,
        private: data.private,
        description: data.description,
        htmlUrl: data.html_url,
        cloneUrl: data.clone_url,
      };
    } catch (err: unknown) {
      throw new GitHubApiError(
        `Failed to fetch repository metadata for ${owner}/${repo}: ${
          err instanceof Error ? err.message : String(err)
        }`
      );
    }
  }

  /**
   * Fetch branches for a repository
   */
  public async listBranches(
    installationId: number,
    owner: string,
    repo: string
  ): Promise<GitHubBranchInfo[]> {
    if (this.isMockMode()) {
      return [
        { name: 'main', commitSha: '0123456789abcdef0123456789abcdef01234567', protected: true },
        { name: 'develop', commitSha: 'fedcba9876543210fedcba9876543210fedcba98', protected: false },
      ];
    }

    try {
      const octokit = await this.getInstallationOctokit(installationId);
      const response = await octokit.repos.listBranches({ owner, repo, per_page: 100 });

      return response.data.map((b) => ({
        name: b.name,
        commitSha: b.commit.sha,
        protected: b.protected,
      }));
    } catch (err: unknown) {
      throw new GitHubApiError(
        `Failed to list branches for ${owner}/${repo}: ${
          err instanceof Error ? err.message : String(err)
        }`
      );
    }
  }

  /**
   * Fetch issue information
   */
  public async getIssue(
    installationId: number,
    owner: string,
    repo: string,
    issueNumber: number
  ): Promise<GitHubIssueInfo> {
    if (this.isMockMode()) {
      return {
        number: issueNumber,
        title: `Mock Issue #${issueNumber}: Bug in authentication flow`,
        body: 'Steps to reproduce: ... Expected: 200 OK. Actual: 500 error.',
        state: 'open',
        htmlUrl: `https://github.com/${owner}/${repo}/issues/${issueNumber}`,
        labels: ['bug', 'backend'],
      };
    }

    try {
      const octokit = await this.getInstallationOctokit(installationId);
      const response = await octokit.issues.get({ owner, repo, issue_number: issueNumber });

      return {
        number: response.data.number,
        title: response.data.title,
        body: response.data.body || null,
        state: response.data.state as 'open' | 'closed',
        htmlUrl: response.data.html_url,
        labels: response.data.labels.map((l) => (typeof l === 'string' ? l : l.name || '')),
      };
    } catch (err: unknown) {
      throw new GitHubApiError(
        `Failed to fetch issue #${issueNumber} for ${owner}/${repo}: ${
          err instanceof Error ? err.message : String(err)
        }`
      );
    }
  }

  /**
   * Create a new GitHub issue on a repository (for tasks created from the web UI)
   */
  public async createIssue(
    installationId: number,
    owner: string,
    repo: string,
    title: string,
    body: string
  ): Promise<GitHubIssueInfo> {
    if (this.isMockMode()) {
      const issueNum = Math.floor(100 + Math.random() * 900);
      return {
        number: issueNum,
        title,
        body,
        state: 'open',
        htmlUrl: `https://github.com/${owner}/${repo}/issues/${issueNum}`,
        labels: [],
      };
    }

    try {
      const tokenResp = await this.appOctokit!.apps.createInstallationAccessToken({
        installation_id: installationId,
      });
      const octokit = new Octokit({ auth: tokenResp.data.token });
      const response = await octokit.issues.create({
        owner,
        repo,
        title: title.slice(0, 240),
        body,
      });

      return {
        number: response.data.number,
        title: response.data.title,
        body: response.data.body || null,
        state: response.data.state as 'open' | 'closed',
        htmlUrl: response.data.html_url,
        labels: response.data.labels.map((l) => (typeof l === 'string' ? l : l.name || '')),
      };
    } catch (err: unknown) {
      throw new GitHubApiError(
        `Failed to create issue on ${owner}/${repo}: ${
          err instanceof Error ? err.message : String(err)
        }`
      );
    }
  }

  /**
   * Clear cached tokens (useful for testing or rotation)
   */
  public clearTokenCache(): void {
    this.tokenCache.clear();
  }
}

export const githubService = new GitHubService();
