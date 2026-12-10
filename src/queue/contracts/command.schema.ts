import { z } from 'zod';

export const RepositoryInfoSchema = z.object({
  repositoryId: z.string().describe('Internal ID of the repository doc'),
  owner: z.string().describe('GitHub organization or user login'),
  name: z.string().describe('GitHub repository name'),
  fullName: z.string().describe('Full GitHub repository name (owner/name)'),
  defaultBranch: z.string().describe('Default branch (e.g. main)'),
  installationId: z.number().int().positive().describe('GitHub App installation ID'),
});

export const TaskInfoSchema = z.object({
  type: z.enum(['GITHUB_ISSUE', 'CUSTOM_TASK', 'PULL_REQUEST_REVIEW']).describe('Type of task'),
  issueNumber: z.number().int().positive().optional().describe('GitHub Issue number if applicable'),
  title: z.string().optional().describe('Short title of task'),
  description: z.string().min(1).describe('Task instructions and requirements'),
});

export const GitConfigSchema = z.object({
  baseBranch: z.string().min(1).describe('Base git branch to branch off'),
  targetBranch: z.string().min(1).describe('Target git branch where agent pushes changes'),
});

export const AgentConfigSchema = z.object({
  provider: z.string().min(1).describe('Configured AI model provider'),
  model: z.string().min(1).describe('Configured AI model name'),
});

export const ExecutionLimitsSchema = z.object({
  timeoutSeconds: z.number().int().positive().default(1800).describe('Max execution time in seconds'),
  cpuLimit: z.string().default('1').describe('Kubernetes/container CPU limit'),
  memoryLimit: z.string().default('2Gi').describe('Kubernetes/container memory limit'),
  additionalInstructions: z.string().optional().describe('Optional system prompts or runtime flags'),
});

export const CreateAgentCommandSchema = z.object({
  schemaVersion: z.literal(1).describe('Version of command schema'),
  commandId: z.string().describe('Unique command ID for idempotency (e.g. cmd_...)'),
  correlationId: z.string().describe('Distributed tracing correlation ID (e.g. corr_...)'),
  commandType: z.literal('CREATE_AGENT'),
  agentId: z.string().describe('Unique agent identifier (e.g. agent_...)'),
  executionId: z.string().describe('Unique execution run identifier (e.g. exec_...)'),
  projectId: z.string().describe('Project workspace ID'),
  requestedBy: z.string().describe('Internal user ID who requested the agent'),
  repository: RepositoryInfoSchema,
  task: TaskInfoSchema,
  git: GitConfigSchema,
  agentConfig: AgentConfigSchema,
  execution: ExecutionLimitsSchema,
  createdAt: z.string().datetime().describe('UTC ISO creation timestamp'),
});

export const CancelAgentCommandSchema = z.object({
  schemaVersion: z.literal(1).describe('Version of command schema'),
  commandId: z.string().describe('Unique command ID for idempotency'),
  correlationId: z.string().describe('Distributed tracing correlation ID'),
  commandType: z.literal('CANCEL_AGENT'),
  agentId: z.string().describe('Target agent identifier'),
  executionId: z.string().describe('Target execution identifier'),
  projectId: z.string().describe('Project workspace ID'),
  requestedBy: z.string().describe('User ID who requested cancellation'),
  reason: z.string().optional().describe('Reason for cancellation'),
  createdAt: z.string().datetime().describe('UTC ISO creation timestamp'),
});

export const AgentCommandSchema = z.discriminatedUnion('commandType', [
  CreateAgentCommandSchema,
  CancelAgentCommandSchema,
]);

export type RepositoryInfo = z.infer<typeof RepositoryInfoSchema>;
export type TaskInfo = z.infer<typeof TaskInfoSchema>;
export type GitConfig = z.infer<typeof GitConfigSchema>;
export type AgentConfig = z.infer<typeof AgentConfigSchema>;
export type ExecutionLimits = z.infer<typeof ExecutionLimitsSchema>;
export type CreateAgentCommand = z.infer<typeof CreateAgentCommandSchema>;
export type CancelAgentCommand = z.infer<typeof CancelAgentCommandSchema>;
export type AgentCommand = z.infer<typeof AgentCommandSchema>;

export const COMMAND_QUEUE_NAME = 'agent.commands.v1';
export const DEAD_LETTER_QUEUE_NAME = 'agent.dead-letter.v1';
export const EVENTS_QUEUE_NAME = 'agent.events.v1';
