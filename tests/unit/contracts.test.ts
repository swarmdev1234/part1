import { describe, it, expect } from 'vitest';
import {
  CreateAgentCommandSchema,
  CancelAgentCommandSchema,
  AgentCommandSchema,
  COMMAND_QUEUE_NAME,
} from '../../src/queue/contracts/command.schema.js';

describe('Agent Command Queue Contracts', () => {
  it('validates a valid CREATE_AGENT command schema', () => {
    const validCommand = {
      schemaVersion: 1,
      commandId: 'cmd_123456',
      correlationId: 'corr_654321',
      commandType: 'CREATE_AGENT' as const,
      agentId: 'agent_abc',
      executionId: 'exec_xyz',
      projectId: 'proj_001',
      requestedBy: 'user_42',
      repository: {
        repositoryId: 'repo_999',
        owner: 'octocat',
        name: 'hello-world',
        fullName: 'octocat/hello-world',
        defaultBranch: 'main',
        installationId: 12345,
      },
      task: {
        type: 'GITHUB_ISSUE' as const,
        issueNumber: 10,
        description: 'Resolve bug in login workflow',
      },
      git: {
        baseBranch: 'main',
        targetBranch: 'swarmdev/agent-abc',
      },
      agentConfig: {
        provider: 'anthropic',
        model: 'claude-3-7-sonnet',
      },
      execution: {
        timeoutSeconds: 1800,
        cpuLimit: '1',
        memoryLimit: '2Gi',
        additionalInstructions: 'Run npm test after applying fix',
      },
      createdAt: '2026-11-17T00:00:00.000Z',
    };

    const parsed = CreateAgentCommandSchema.safeParse(validCommand);
    expect(parsed.success).toBe(true);

    const unionParsed = AgentCommandSchema.safeParse(validCommand);
    expect(unionParsed.success).toBe(true);
  });

  it('validates a valid CANCEL_AGENT command schema', () => {
    const validCancel = {
      schemaVersion: 1,
      commandId: 'cmd_cancel_1',
      correlationId: 'corr_cancel_1',
      commandType: 'CANCEL_AGENT' as const,
      agentId: 'agent_abc',
      executionId: 'exec_xyz',
      projectId: 'proj_001',
      requestedBy: 'user_42',
      reason: 'User cancelled via UI',
      createdAt: '2026-11-17T00:05:00.000Z',
    };

    const parsed = CancelAgentCommandSchema.safeParse(validCancel);
    expect(parsed.success).toBe(true);

    const unionParsed = AgentCommandSchema.safeParse(validCancel);
    expect(unionParsed.success).toBe(true);
  });

  it('rejects commands missing required fields', () => {
    const invalidCommand = {
      schemaVersion: 1,
      commandType: 'CREATE_AGENT',
      agentId: 'agent_abc',
    };

    const parsed = AgentCommandSchema.safeParse(invalidCommand);
    expect(parsed.success).toBe(false);
  });

  it('rejects commands with unknown commandType', () => {
    const unknownCommand = {
      schemaVersion: 1,
      commandType: 'UNKNOWN_COMMAND',
      commandId: 'cmd_1',
    };

    const parsed = AgentCommandSchema.safeParse(unknownCommand);
    expect(parsed.success).toBe(false);
  });

  it('ensures queue name is agent.commands.v1', () => {
    expect(COMMAND_QUEUE_NAME).toBe('agent.commands.v1');
  });
});
