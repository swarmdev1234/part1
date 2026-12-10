import crypto from 'crypto';
import { env } from '../../config/env.js';
import {
  getWebhookDeliveriesCollection,
  getAgentExecutionsCollection,
  getRepositoriesCollection,
  getProjectRepositoriesCollection,
  getInstallationsCollection,
} from '../../database/connection.js';
import { RepositoryDoc, UserDoc, WebhookDeliveryDoc } from '../../database/models/types.js';
import { generateId } from '../../utils/id.js';
import { installationService } from '../installations/installation.service.js';
import { userService } from '../users/user.service.js';
import { projectService } from '../projects/project.service.js';
import { repositoryService } from '../repositories/repository.service.js';
import { agentService } from '../agents/agent.service.js';
import { CreateAgentExecutionSchema } from '../agents/agent.schemas.js';
import { createAuditLog } from '../audit/audit.service.js';

const SWARMDEV_MENTION_REGEX = /\B@swarmdev\b/i;

export class WebhookService {
  /**
   * Verify HMAC SHA-256 signature using timing-safe comparison
   */
  public verifySignature(rawPayload: Buffer | string, signatureHeader?: string): boolean {
    const secret = env.GITHUB_WEBHOOK_SECRET;

    // If no webhook secret is configured in development, allow webhooks
    if (!secret && env.NODE_ENV === 'development') {
      console.warn(
        '⚠️ [GitHub Webhook] No GITHUB_WEBHOOK_SECRET configured in .env; skipping signature verification in development mode.'
      );
      return true;
    }

    if (!signatureHeader) {
      return false;
    }

    const hmac = crypto.createHmac('sha256', secret);
    hmac.update(rawPayload);
    const expectedSignature = `sha256=${hmac.digest('hex')}`;

    try {
      const sigBuf = Buffer.from(signatureHeader, 'utf8');
      const expBuf = Buffer.from(expectedSignature, 'utf8');

      if (sigBuf.length !== expBuf.length) {
        return false;
      }

      return crypto.timingSafeEqual(sigBuf, expBuf);
    } catch {
      return false;
    }
  }

  /**
   * Check for duplicate delivery and record incoming webhook delivery
   */
  public async recordDelivery(
    deliveryId: string,
    eventType: string,
    installationId?: number
  ): Promise<{ isDuplicate: boolean; deliveryDoc: WebhookDeliveryDoc }> {
    const collection = getWebhookDeliveriesCollection();
    const existing = await collection.findOne({ deliveryId });

    if (existing) {
      await collection.updateOne(
        { _id: existing._id },
        {
          $inc: { processingAttempts: 1 },
          $set: { status: 'duplicate' },
        }
      );
      return { isDuplicate: true, deliveryDoc: existing };
    }

    const doc: WebhookDeliveryDoc = {
      _id: generateId('deliv'),
      deliveryId,
      eventType,
      installationId,
      status: 'received',
      processingAttempts: 1,
      receivedAt: new Date().toISOString(),
    };

    await collection.insertOne(doc);
    return { isDuplicate: false, deliveryDoc: doc };
  }

  /**
   * Process webhook event asynchronously
   */
  public async processEvent(
    deliveryId: string,
    eventType: string,
    payload: any
  ): Promise<void> {
    const collection = getWebhookDeliveriesCollection();

    try {
      await collection.updateOne({ deliveryId }, { $set: { status: 'processing' } });

      switch (eventType) {
        case 'installation':
          await this.handleInstallationEvent(payload);
          break;

        case 'installation_repositories':
          await this.handleInstallationRepositoriesEvent(payload);
          break;

        case 'pull_request':
          await this.handlePullRequestEvent(payload);
          break;

        case 'issues':
          await this.handleIssuesEvent(deliveryId, payload);
          break;

        case 'issue_comment':
          await this.handleIssueCommentEvent(deliveryId, payload);
          break;

        case 'push':
          await this.handlePushEvent(deliveryId, payload);
          break;

        default:
          break;
      }

      await collection.updateOne(
        { deliveryId },
        {
          $set: {
            status: 'processed',
            processedAt: new Date().toISOString(),
          },
        }
      );
    } catch (err: unknown) {
      const errorMessage = err instanceof Error ? err.message : String(err);
      await collection.updateOne(
        { deliveryId },
        {
          $set: {
            status: 'failed',
            error: errorMessage,
            processedAt: new Date().toISOString(),
          },
        }
      );
      console.error(`Webhook delivery ${deliveryId} failed processing:`, err);
    }
  }

  private async handleInstallationEvent(payload: any): Promise<void> {
    const { action, installation } = payload;
    if (!installation) return;

    const installationId = installation.id;

    switch (action) {
      case 'created': {
        let createdByUserId: string | null = null;
        if (installation.account?.id && installation.account?.login) {
          const user = await userService.syncUser({
            githubId: installation.account.id,
            githubUsername: installation.account.login,
            displayName: installation.account.login,
            avatarUrl: installation.account.avatar_url || '',
            email: null,
          });
          createdByUserId = user._id;
        }

        await installationService.upsertInstallation({
          githubInstallationId: installationId,
          accountLogin: installation.account.login,
          accountType: installation.account.type,
          accountId: installation.account.id,
          createdByUserId,
          status: 'active',
          repositorySelection: installation.repository_selection || 'all',
        });
        // Sync repositories
        await installationService.syncInstallationRepositories(installationId);
        break;
      }

      case 'deleted':
        await installationService.updateStatus(installationId, 'deleted');
        break;

      case 'suspend':
        await installationService.updateStatus(installationId, 'suspended');
        break;

      case 'unsuspend':
        await installationService.updateStatus(installationId, 'active');
        break;
    }
  }

  private async handleInstallationRepositoriesEvent(payload: any): Promise<void> {
    const { action, installation, repositories_added, repositories_removed } = payload;
    if (!installation) return;

    const installationId = installation.id;

    if (action === 'added' && Array.isArray(repositories_added)) {
      await installationService.addRepositories(installationId, repositories_added);
    } else if (action === 'removed' && Array.isArray(repositories_removed)) {
      const removedIds = repositories_removed.map((r: any) => r.id);
      await installationService.removeRepositories(installationId, removedIds);
    }
  }

  private async handlePullRequestEvent(payload: any): Promise<void> {
    const { action, pull_request } = payload;
    if (!pull_request) return;

    // Check if branch name matches any agent execution branch (e.g. swarmdev/agent-...)
    const headBranch = pull_request.head?.ref;
    if (!headBranch) return;

    const executions = getAgentExecutionsCollection();
    const execution = await executions.findOne({
      $or: [{ branchName: headBranch }, { 'git.targetBranch': headBranch }],
    });

    if (execution) {
      await executions.updateOne(
        { _id: execution._id },
        {
          $set: {
            pullRequestUrl: pull_request.html_url,
            pullRequestNumber: pull_request.number,
            updatedAt: new Date().toISOString(),
          },
        }
      );

      await createAuditLog({
        serviceId: 'github-webhook',
        action: 'AGENT_PR_ASSOCIATED',
        resourceType: 'agentExecution',
        resourceId: execution.executionId,
        metadata: {
          prNumber: pull_request.number,
          prUrl: pull_request.html_url,
          action,
        },
      });
    }
  }

  private async handleIssuesEvent(deliveryId: string, payload: any): Promise<void> {
    const action = payload.action;
    const issue = payload.issue || {};
    const repo = payload.repository?.full_name || 'unknown';
    const author = issue.user?.login || payload.sender?.login || 'unknown';

    console.log(
      `📌 [GitHub Webhook: ISSUES] Action: ${action} | Repo: ${repo} | Issue #${issue.number}: "${issue.title}" | Author: @${author}`
    );

    await createAuditLog({
      serviceId: 'github-webhook',
      action: 'GITHUB_EVENT_ISSUES',
      resourceType: 'issue',
      resourceId: String(issue.number || deliveryId),
      metadata: {
        action,
        issueNumber: issue.number,
        title: issue.title,
        body: issue.body,
        state: issue.state,
        url: issue.html_url,
        labels: issue.labels?.map((l: any) => (typeof l === 'string' ? l : l.name)),
        repository: repo,
        author,
        deliveryId,
      },
    });

    if (
      (action === 'opened' || action === 'reopened') &&
      payload.sender?.type !== 'Bot' &&
      !(typeof issue.body === 'string' && issue.body.includes('<!-- swarmdev-managed-task -->'))
    ) {
      const combined = [issue.title, issue.body].filter(Boolean).join('\n\n');
      if (SWARMDEV_MENTION_REGEX.test(combined)) {
        const description = this.stripSwarmdevMention(combined) || String(issue.title || '').trim();
        await this.triggerAgentFromWebhook({
          payload,
          issueNumber: issue.number,
          description,
        });
      }
    }
  }

  private async handleIssueCommentEvent(deliveryId: string, payload: any): Promise<void> {
    const action = payload.action;
    const issue = payload.issue || {};
    const comment = payload.comment || {};
    const repo = payload.repository?.full_name || 'unknown';
    const commenter = comment.user?.login || payload.sender?.login || 'unknown';

    console.log(
      `💬 [GitHub Webhook: ISSUE_COMMENT] Action: ${action} | Repo: ${repo} | Issue #${issue.number} | Author: @${commenter} | Comment: "${comment.body?.slice(0, 100)}"`
    );

    await createAuditLog({
      serviceId: 'github-webhook',
      action: 'GITHUB_EVENT_ISSUE_COMMENT',
      resourceType: 'issue_comment',
      resourceId: String(comment.id || deliveryId),
      metadata: {
        action,
        issueNumber: issue.number,
        commentId: comment.id,
        commentBody: comment.body,
        repository: repo,
        commenter,
        deliveryId,
      },
    });

    if (
      action === 'created' &&
      comment.user?.type !== 'Bot' &&
      payload.sender?.type !== 'Bot' &&
      typeof comment.body === 'string' &&
      SWARMDEV_MENTION_REGEX.test(comment.body)
    ) {
      const cleanedComment = this.stripSwarmdevMention(comment.body);
      const description = [
        issue.title ? `Issue #${issue.number}: ${issue.title}` : '',
        cleanedComment,
      ]
        .filter(Boolean)
        .join('\n\n');

      await this.triggerAgentFromWebhook({
        payload,
        issueNumber: issue.number,
        description,
      });
    }
  }

  private stripSwarmdevMention(text: string): string {
    return text.replace(/\B@swarmdev\b[:\s]*/gi, '').trim();
  }

  private async triggerAgentFromWebhook(params: {
    payload: any;
    issueNumber: unknown;
    description: string;
  }): Promise<void> {
    const { payload, issueNumber, description } = params;
    if (typeof issueNumber !== 'number' || !Number.isInteger(issueNumber) || issueNumber <= 0) {
      return;
    }
    if (!description.trim()) {
      return;
    }

    const githubRepoId = payload.repository?.id;
    const repoFullName = payload.repository?.full_name;
    const installationId = payload.installation?.id;

    // 1. Ensure installation and dedicated owner user exist for this GitHub profile/org
    let installation =
      typeof installationId === 'number'
        ? await installationService.getInstallationByGithubId(installationId)
        : null;

    if (!installation && typeof installationId === 'number' && payload.repository?.owner) {
      const ownerAccount = payload.repository.owner;
      const accountLogin = ownerAccount.login || (typeof repoFullName === 'string' ? repoFullName.split('/')[0] : 'github-user');
      const accountId = typeof ownerAccount.id === 'number' ? ownerAccount.id : payload.sender?.id;
      const accountType = ownerAccount.type === 'Organization' ? 'Organization' : 'User';

      let ownerUserId: string | null = null;
      if (typeof accountId === 'number') {
        const synced = await userService.syncUser({
          githubId: accountId,
          githubUsername: accountLogin,
          displayName: accountLogin,
          avatarUrl: ownerAccount.avatar_url || '',
          email: null,
        });
        ownerUserId = synced._id;
      }

      installation = await installationService.upsertInstallation({
        githubInstallationId: installationId,
        accountLogin,
        accountType,
        accountId: typeof accountId === 'number' ? accountId : installationId,
        createdByUserId: ownerUserId,
        status: 'active',
        repositorySelection: 'selected',
      });
    }

    let ownerUser: UserDoc | null = null;
    if (installation?.createdByUserId) {
      ownerUser = await userService.getUserById(installation.createdByUserId);
    }
    if (!ownerUser && installation?.accountId) {
      ownerUser = await userService.getUserByGithubId(installation.accountId);
      if (!ownerUser) {
        ownerUser = await userService.syncUser({
          githubId: installation.accountId,
          githubUsername: installation.accountLogin,
          displayName: installation.accountLogin,
          avatarUrl: '',
          email: null,
        });
      }
      if (!installation.createdByUserId) {
        await getInstallationsCollection().updateOne(
          { _id: installation._id },
          { $set: { createdByUserId: ownerUser._id, updatedAt: new Date().toISOString() } }
        );
      }
    }

    // Fallback to sender if installation had no account metadata
    const senderId = payload.sender?.id;
    const senderLogin = payload.sender?.login;
    let senderUser: UserDoc | null =
      typeof senderId === 'number'
        ? await userService.getUserByGithubId(senderId)
        : null;

    if (!senderUser && typeof senderId === 'number' && typeof senderLogin === 'string') {
      senderUser = await userService.syncUser({
        githubId: senderId,
        githubUsername: senderLogin,
        displayName: senderLogin,
        avatarUrl: payload.sender?.avatar_url || '',
        email: null,
      });
    }

    if (!ownerUser) {
      ownerUser = senderUser;
    }

    if (!ownerUser) {
      console.warn(
        `⚠️ [GitHub Webhook] Cannot auto-dispatch @swarmdev task: no GitHub user could be resolved for ${repoFullName || githubRepoId}.`
      );
      return;
    }

    // 2. Ensure repository exists in Core (sync from GitHub or create from webhook payload)
    const reposCollection = getRepositoriesCollection();
    let repository = await reposCollection.findOne({
      $or: [
        ...(typeof githubRepoId === 'number' ? [{ githubRepositoryId: githubRepoId }] : []),
        ...(typeof repoFullName === 'string' ? [{ fullName: repoFullName }] : []),
      ],
    });

    if (!repository && typeof installationId === 'number') {
      await installationService.syncInstallationRepositories(installationId);
      repository = await reposCollection.findOne({
        $or: [
          ...(typeof githubRepoId === 'number' ? [{ githubRepositoryId: githubRepoId }] : []),
          ...(typeof repoFullName === 'string' ? [{ fullName: repoFullName }] : []),
        ],
      });
    }

    if (!repository && typeof githubRepoId === 'number' && typeof repoFullName === 'string') {
      const [ownerName = '', repoName = ''] = repoFullName.split('/');
      const now = new Date().toISOString();
      const newRepo: RepositoryDoc = {
        _id: generateId('repo'),
        githubRepositoryId: githubRepoId,
        owner: payload.repository?.owner?.login || ownerName,
        name: payload.repository?.name || repoName,
        fullName: repoFullName,
        defaultBranch: payload.repository?.default_branch || 'main',
        installationId: typeof installationId === 'number' ? installationId : 0,
        private: Boolean(payload.repository?.private),
        createdAt: now,
        updatedAt: now,
      };
      await reposCollection.insertOne(newRepo);
      repository = newRepo;
    }

    if (!repository) {
      console.warn(
        `⚠️ [GitHub Webhook] Cannot auto-dispatch @swarmdev task: repository ${repoFullName || githubRepoId} could not be synced or created.`
      );
      return;
    }

    // 3. Ensure project exists and is linked to this repository
    let associations = await getProjectRepositoriesCollection()
      .find({ repositoryId: repository._id })
      .toArray();

    if (associations.length === 0) {
      const userProjects = await projectService.listUserProjects(ownerUser._id);
      let project = userProjects.find((p) => p.name === repository!.fullName);
      if (!project) {
        project = await projectService.createProject(ownerUser._id, {
          name: repository.fullName,
          description: `Auto-created workspace for ${repository.fullName}`,
        });
      }

      const link = await repositoryService.associateRepository(
        project._id,
        repository._id,
        ownerUser._id
      );
      associations = [link];
      console.log(
        `🆕 [GitHub Webhook] Auto-created/linked project ${project._id} (${project.name}) with repository ${repository.fullName} for user ${ownerUser.githubUsername}`
      );
    }

    const requestedBy = senderUser?._id || ownerUser._id;

    const executionInput = CreateAgentExecutionSchema.parse({
      repositoryId: repository._id,
      git: {
        baseBranch: repository.defaultBranch || 'main',
      },
      task: {
        type: 'GITHUB_ISSUE',
        issueNumber,
        description,
      },
    });

    for (const assoc of associations) {
      const execution = await agentService.createExecution(
        assoc.projectId,
        requestedBy,
        executionInput
      );

      console.log(
        `🤖 [GitHub Webhook] Enqueued CREATE_AGENT ${execution.agentId} (${execution.executionId}) for ${repository.fullName}#${issueNumber} in project ${assoc.projectId}`
      );
    }
  }

  private async handlePushEvent(deliveryId: string, payload: any): Promise<void> {
    const ref = payload.ref || 'unknown';
    const repo = payload.repository?.full_name || 'unknown';
    const sender = payload.sender?.login || 'unknown';
    const commitsCount = Array.isArray(payload.commits) ? payload.commits.length : 0;

    console.log(
      `🚀 [GitHub Webhook: PUSH] Ref: ${ref} | Repo: ${repo} | Commits: ${commitsCount} | Pushed by: @${sender}`
    );

    await createAuditLog({
      serviceId: 'github-webhook',
      action: 'GITHUB_EVENT_PUSH',
      resourceType: 'push',
      resourceId: deliveryId,
      metadata: {
        ref,
        repository: repo,
        sender,
        commitsCount,
      },
    });
  }
}

export const webhookService = new WebhookService();
