import { z } from 'zod';

export const CreateProjectSchema = z.object({
  name: z.string().min(1).max(100).describe('Project workspace name'),
  description: z.string().max(500).optional().default('').describe('Project description'),
});

export const UpdateProjectSchema = z.object({
  name: z.string().min(1).max(100).optional().describe('New project name'),
  description: z.string().max(500).optional().describe('New project description'),
});

export const AssociateRepositorySchema = z.object({
  repositoryId: z.string().min(1).describe('Internal ID of the repository to associate'),
});

export type CreateProjectInput = z.infer<typeof CreateProjectSchema>;
export type UpdateProjectInput = z.infer<typeof UpdateProjectSchema>;
export type AssociateRepositoryInput = z.infer<typeof AssociateRepositorySchema>;
