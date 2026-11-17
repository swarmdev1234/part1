import crypto from 'crypto';
import { env } from '../../config/env.js';
import {
  getWebhookDeliveriesCollection,
  getAgentExecutionsCollection,
} from '../../database/connection.js';
import { WebhookDeliveryDoc } from '../../database/models/types.js';
import { generateId } from '../../utils/id.js';
import { installationService } from '../installations/installation.service.js';
import { createAuditLog } from '../audit/audit.service.js';

export class WebhookService {
  /**
   * Verify HMAC SHA-256 signature using timing-safe comparison
   */
  public verifySignature(rawPayload: Buffer | string, signatureHeader?: string): boolean {
    if (!signatureHeader) {
      return false;
    }

    const secret = env.GITHUB_WEBHOOK_SECRET;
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
        case 'issue_comment':
        case 'push':
          // Logged and saved for extensible rule-based triggers
          await createAuditLog({
            serviceId: 'github-webhook',
            action: `GITHUB_EVENT_${eventType.toUpperCase()}`,
            resourceType: 'webhook',
            resourceId: deliveryId,
            metadata: {
              action: payload.action,
              repository: payload.repository?.full_name,
              sender: payload.sender?.login,
            },
          });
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
}

export const webhookService = new WebhookService();
