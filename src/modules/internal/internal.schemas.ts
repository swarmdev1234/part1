import { z } from 'zod';

export const RequestInstallationTokenSchema = z.object({
  installationId: z.coerce.number().int().positive().describe('GitHub App installation ID'),
  repositoryId: z.string().min(1).describe('Internal ID or GitHub ID of target repository'),
  executionId: z.string().min(1).describe('Agent execution ID requesting access'),
});

export const AgentStatusEventSchema = z.object({
  eventId: z.string().min(1).describe('Unique monitoring event ID'),
  agentId: z.string().min(1).describe('Target agent ID'),
  executionId: z.string().min(1).describe('Target execution ID'),
  correlationId: z.string().min(1).describe('Distributed tracing correlation ID'),
  status: z.enum([
    'CREATED',
    'QUEUED',
    'PROVISIONING',
    'STARTING',
    'RUNNING',
    'COMPLETED',
    'FAILED',
    'CANCELLED',
    'TIMED_OUT',
  ]),
  timestamp: z.string().datetime().describe('UTC ISO event timestamp'),
  pullRequestUrl: z.string().url().optional().describe('URL to created pull request'),
  pullRequestNumber: z.number().int().positive().optional(),
  branchName: z.string().optional(),
  commitSha: z.string().optional(),
  failureReason: z.string().optional(),
  metadata: z.record(z.unknown()).optional(),
});

export type RequestInstallationTokenInput = z.infer<typeof RequestInstallationTokenSchema>;
export type AgentStatusEventInput = z.infer<typeof AgentStatusEventSchema>;
