import { getInstallationsCollection, getUsersCollection } from '../../database/connection.js';
import { UserDoc } from '../../database/models/types.js';
import { generateId } from '../../utils/id.js';
import { SyncUserInput } from './user.schemas.js';
import { createAuditLog } from '../audit/audit.service.js';

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export class UserService {
  async syncUser(input: SyncUserInput): Promise<UserDoc> {
    const usersCollection = getUsersCollection();
    const now = new Date().toISOString();

    let existing = await usersCollection.findOne({ githubId: input.githubId });

    // Reconcile any legacy placeholder user (githubId <= 100) matching the same GitHub username
    if (!existing && input.githubUsername) {
      existing = await usersCollection.findOne({
        githubId: { $lte: 100 },
        githubUsername: { $regex: `^${escapeRegex(input.githubUsername)}$`, $options: 'i' },
      });
    }

    if (existing) {
      await usersCollection.updateOne(
        { _id: existing._id },
        {
          $set: {
            githubId: input.githubId,
            githubUsername: input.githubUsername,
            displayName: input.displayName || existing.displayName || input.githubUsername,
            avatarUrl: input.avatarUrl || existing.avatarUrl,
            email: input.email !== undefined && input.email !== null ? input.email : existing.email,
            updatedAt: now,
          },
        }
      );

      const updated = (await usersCollection.findOne({ _id: existing._id }))!;
      await this.linkOwnedInstallations(updated);
      return updated;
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
    await this.linkOwnedInstallations(newUser);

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

  private async linkOwnedInstallations(user: UserDoc): Promise<void> {
    await getInstallationsCollection().updateMany(
      {
        $or: [
          { accountId: user.githubId },
          {
            accountLogin: { $regex: `^${escapeRegex(user.githubUsername)}$`, $options: 'i' },
            accountType: 'User',
          },
        ],
        $and: [{ $or: [{ createdByUserId: null }, { createdByUserId: { $exists: false } }] }],
      },
      {
        $set: {
          createdByUserId: user._id,
          updatedAt: new Date().toISOString(),
        },
      }
    );
  }

  async getUserById(userId: string): Promise<UserDoc | null> {
    return getUsersCollection().findOne({ _id: userId });
  }

  async getUserByGithubId(githubId: number): Promise<UserDoc | null> {
    return getUsersCollection().findOne({ githubId });
  }
}

export const userService = new UserService();
