import { z } from 'zod';

export const CreateAgentExecutionSchema = z.object({
  repositoryId: z.string().min(1).describe('Associated repository ID'),
  task: z.object({
    type: z
      .enum(['GITHUB_ISSUE', 'PROMPT', 'CUSTOM', 'CUSTOM_TASK', 'PULL_REQUEST_REVIEW'])
      .default('PROMPT'),
    issueNumber: z.number().int().positive().optional(),
    title: z.string().min(1).max(240).optional(),
    description: z.string().min(1).describe('Task instructions and requirements'),
  }),
  git: z
    .object({
      baseBranch: z.string().min(1).default('main'),
      targetBranch: z.string().optional(),
    })
    .default({ baseBranch: 'main' }),
  agentConfig: z
    .object({
      provider: z.string().default('configurable'),
      model: z.string().default('configurable'),
    })
    .default({ provider: 'configurable', model: 'configurable' }),
  execution: z
    .object({
      timeoutSeconds: z.number().int().positive().default(1800),
      cpuLimit: z.string().default('1'),
      memoryLimit: z.string().default('2Gi'),
      additionalInstructions: z.string().optional(),
    })
    .default({
      timeoutSeconds: 1800,
      cpuLimit: '1',
      memoryLimit: '2Gi',
    }),
});

export const CancelAgentExecutionSchema = z.object({
  reason: z.string().optional().describe('Reason for cancellation'),
});

export type CreateAgentExecutionInput = z.infer<typeof CreateAgentExecutionSchema>;
export type CancelAgentExecutionInput = z.infer<typeof CancelAgentExecutionSchema>;
