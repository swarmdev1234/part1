import { getUsersCollection } from '../../database/connection.js';
import { UserDoc } from '../../database/models/types.js';
import { generateId } from '../../utils/id.js';
import { SyncUserInput } from './user.schemas.js';
import { createAuditLog } from '../audit/audit.service.js';

export class UserService {
  async syncUser(input: SyncUserInput): Promise<UserDoc> {
    const usersCollection = getUsersCollection();
    const now = new Date().toISOString();

    const existing = await usersCollection.findOne({ githubId: input.githubId });

    if (existing) {
      await usersCollection.updateOne(
        { _id: existing._id },
        {
          $set: {
            githubUsername: input.githubUsername,
            displayName: input.displayName || input.githubUsername,
            avatarUrl: input.avatarUrl || existing.avatarUrl,
            email: input.email !== undefined ? input.email : existing.email,
            updatedAt: now,
          },
        }
      );

      const updated = await usersCollection.findOne({ _id: existing._id });
      return updated!;
    }

    const newUser: UserDoc = {
      _id: generateId('user'),
      githubId: input.githubId,
      githubUsername: input.githubUsername,
      displayName: input.displayName || input.githubUsername,
      avatarUrl: input.avatarUrl || '',
      email: input.email || null,
      createdAt: now,
      updatedAt: now,
    };

    await usersCollection.insertOne(newUser);

    await createAuditLog({
      userId: newUser._id,
      serviceId: 'swarmdev-bff',
      action: 'USER_SYNCED',
      resourceType: 'user',
      resourceId: newUser._id,
      metadata: { githubId: input.githubId, githubUsername: input.githubUsername },
    });

    return newUser;
  }

  async getUserById(userId: string): Promise<UserDoc | null> {
    return getUsersCollection().findOne({ _id: userId });
  }

  async getUserByGithubId(githubId: number): Promise<UserDoc | null> {
    return getUsersCollection().findOne({ githubId });
  }
}

export const userService = new UserService();
