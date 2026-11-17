export interface GitHubRepositoryMetadata {
  id: number;
  name: string;
  fullName: string;
  owner: string;
  defaultBranch: string;
  private: boolean;
  description: string | null;
  htmlUrl: string;
  cloneUrl: string;
}

export interface GitHubBranchInfo {
  name: string;
  commitSha: string;
  protected: boolean;
}

export interface GitHubIssueInfo {
  number: number;
  title: string;
  body: string | null;
  state: 'open' | 'closed';
  htmlUrl: string;
  labels: string[];
}

export interface InstallationTokenResult {
  token: string;
  expiresAt: string;
  repositoryId?: string;
  permissions?: Record<string, string>;
}
