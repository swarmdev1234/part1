export type AgentStatus =
  | 'CREATED'
  | 'QUEUED'
  | 'PROVISIONING'
  | 'STARTING'
  | 'RUNNING'
  | 'COMPLETED'
  | 'FAILED'
  | 'CANCELLED'
  | 'TIMED_OUT';

export interface UserDoc {
  _id: string;
  githubId: number;
  githubUsername: string;
  displayName: string;
  avatarUrl: string;
  email: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectMember {
  userId: string;
  role: 'owner' | 'admin' | 'member';
  addedAt: string;
}

export interface ProjectDoc {
  _id: string;
  name: string;
  description: string;
  ownerUserId: string;
  members: ProjectMember[];
  createdAt: string;
  updatedAt: string;
}

export type InstallationStatus = 'active' | 'suspended' | 'deleted';
export type RepositorySelection = 'all' | 'selected';

export interface InstallationDoc {
  _id: string;
  githubInstallationId: number;
  accountLogin: string;
  accountType: 'User' | 'Organization';
  accountId: number;
  createdByUserId: string | null;
  status: InstallationStatus;
  repositorySelection: RepositorySelection;
  createdAt: string;
  updatedAt: string;
}

export interface RepositoryDoc {
  _id: string;
  githubRepositoryId: number;
  owner: string;
  name: string;
  fullName: string;
  defaultBranch: string;
  installationId: number;
  private: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectRepositoryDoc {
  _id: string;
  projectId: string;
  repositoryId: string;
  addedByUserId: string;
  createdAt: string;
}

export interface TaskDoc {
  type: 'GITHUB_ISSUE' | 'PROMPT' | 'CUSTOM' | 'CUSTOM_TASK' | 'PULL_REQUEST_REVIEW';
  issueNumber?: number;
  title?: string;
  description: string;
}

export interface GitConfigDoc {
  baseBranch: string;
  targetBranch: string;
}

export interface AgentConfigDoc {
  provider: string;
  model: string;
}

export interface ExecutionConfigDoc {
  timeoutSeconds: number;
  cpuLimit: string;
  memoryLimit: string;
  additionalInstructions?: string;
}

export interface AgentExecutionDoc {
  _id: string;
  agentId: string;
  executionId: string;
  projectId: string;
  repositoryId: string;
  requestedBy: string;
  commandId: string;
  correlationId: string;
  task: TaskDoc;
  git: GitConfigDoc;
  agentConfig: AgentConfigDoc;
  executionConfig: ExecutionConfigDoc;
  status: AgentStatus;
  cancellationRequested: boolean;
  pullRequestUrl?: string;
  pullRequestNumber?: number;
  branchName?: string;
  commitSha?: string;
  failureReason?: string;
  createdAt: string;
  queuedAt?: string;
  startedAt?: string;
  completedAt?: string;
  updatedAt: string;
}

export type WebhookProcessingStatus =
  | 'received'
  | 'processing'
  | 'processed'
  | 'duplicate'
  | 'ignored'
  | 'failed';

export interface WebhookDeliveryDoc {
  _id: string;
  deliveryId: string;
  eventType: string;
  installationId?: number;
  status: WebhookProcessingStatus;
  processingAttempts: number;
  receivedAt: string;
  processedAt?: string;
  error?: string;
}

export interface AuditLogDoc {
  _id: string;
  userId?: string;
  serviceId: string;
  action: string;
  resourceType: string;
  resourceId: string;
  metadata?: Record<string, unknown>;
  timestamp: string;
}
