import { z } from 'zod';

export const SyncUserSchema = z.object({
  githubId: z.coerce.number().int().positive().describe('Stable GitHub numeric user ID'),
  githubUsername: z.string().min(1).describe('GitHub username / handle'),
  displayName: z.string().optional().default('').describe('Display name'),
  avatarUrl: z.string().optional().default('').describe('Avatar URL'),
  email: z.string().email().nullable().optional().describe('User email address'),
});

export type SyncUserInput = z.infer<typeof SyncUserSchema>;
