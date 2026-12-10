import crypto from 'crypto';
import { env } from '../../config/env.js';
import {
  getWebhookDeliveriesCollection,
  getAgentExecutionsCollection,
  getRepositoriesCollection,
  getProjectRepositoriesCollection,
  getUsersCollection,
} from '../../database/connection.js';
import { WebhookDeliveryDoc } from '../../database/models/types.js';
import { generateId } from '../../utils/id.js';
import { installationService } from '../installations/installation.service.js';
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
      case 'created':
        await installationService.upsertInstallation({
          githubInstallationId: installationId,
          accountLogin: installation.account.login,
          accountType: installation.account.type,
          accountId: installation.account.id,
          status: 'active',
          repositorySelection: installation.repository_selection || 'all',
        });
        // Sync repositories
        await installationService.syncInstallationRepositories(installationId);
        break;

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

    if ((action === 'opened' || action === 'reopened') && payload.sender?.type !== 'Bot') {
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

    if (!repository) {
      console.warn(
        `⚠️ [GitHub Webhook] Cannot auto-dispatch @swarmdev task: repository ${repoFullName || githubRepoId} is not synced in Core.`
      );
      return;
    }

    const associations = await getProjectRepositoriesCollection()
      .find({ repositoryId: repository._id })
      .toArray();

    if (associations.length === 0) {
      console.warn(
        `⚠️ [GitHub Webhook] Cannot auto-dispatch @swarmdev task: repository ${repository.fullName} is not associated with any project.`
      );
      return;
    }

    const senderId = payload.sender?.id;
    const senderLogin = payload.sender?.login;
    const user =
      typeof senderId === 'number' || typeof senderLogin === 'string'
        ? await getUsersCollection().findOne({
            $or: [
              ...(typeof senderId === 'number' ? [{ githubId: senderId }] : []),
              ...(typeof senderLogin === 'string' ? [{ githubUsername: senderLogin }] : []),
            ],
          })
        : null;

    const requestedBy = user?._id || associations[0].addedByUserId;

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
