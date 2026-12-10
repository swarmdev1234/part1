import { getAgentExecutionsCollection } from '../../database/connection.js';
import { AgentExecutionDoc, AgentStatus } from '../../database/models/types.js';
import { generateId, generateCorrelationId } from '../../utils/id.js';
import { NotFoundError, ConflictError } from '../../utils/errors.js';
import { CreateAgentExecutionInput, CancelAgentExecutionInput } from './agent.schemas.js';
import { repositoryService } from '../repositories/repository.service.js';
import { githubService } from '../github/github.service.js';
import { publishAgentCommand } from '../../queue/commandQueue.js';
import { CreateAgentCommand, CancelAgentCommand } from '../../queue/contracts/command.schema.js';
import { isTerminalState, validateStateTransition } from './agent.stateMachine.js';
import { createAuditLog } from '../audit/audit.service.js';

export class AgentService {
  private normalizeTaskTypeForAol(
    rawType: CreateAgentExecutionInput['task']['type'],
    issueNumber?: number
  ): 'GITHUB_ISSUE' | 'CUSTOM_TASK' | 'PULL_REQUEST_REVIEW' {
    if (issueNumber) return 'GITHUB_ISSUE';
    if (rawType === 'GITHUB_ISSUE' || rawType === 'PULL_REQUEST_REVIEW') return rawType;
    return 'CUSTOM_TASK';
  }

  /**
   * Create a new agent execution and publish CREATE_AGENT command
   */
  async createExecution(
    projectId: string,
    userId: string,
    input: CreateAgentExecutionInput,
    options?: { createGithubIssue?: boolean }
  ): Promise<AgentExecutionDoc> {
    // 1. Verify repository association and active installation
    const { repository, installationId } = await repositoryService.verifyProjectRepositoryAccess(
      projectId,
      input.repositoryId
    );

    const derivedTitle =
      input.task.title?.trim() ||
      input.task.description.split('\n')[0]?.trim().slice(0, 120) ||
      'SwarmDev Autonomous Task';

    // When dispatched from the frontend without an existing GitHub Issue, create a real GitHub
    // Issue so GitHub + Smee receive the issue event and AOL executes with the linked issueNumber.
    let resolvedIssueNumber = input.task.issueNumber;
    if (options?.createGithubIssue && !resolvedIssueNumber && !githubService.isMockMode()) {
      try {
        const createdIssue = await githubService.createIssue(
          installationId,
          repository.owner,
          repository.name,
          derivedTitle,
          `${input.task.description}\n\n<!-- swarmdev-managed-task -->`
        );
        resolvedIssueNumber = createdIssue.number;
        console.log(
          `📝 [Core] Created GitHub Issue #${createdIssue.number} on ${repository.fullName} for frontend task`
        );
      } catch (err) {
        console.warn(
          `⚠️ [Core] Could not auto-create GitHub Issue on ${repository.fullName} (${err instanceof Error ? err.message : String(err)}); dispatching as CUSTOM_TASK.`
        );
      }
    }

    const resolvedTaskType = this.normalizeTaskTypeForAol(input.task.type, resolvedIssueNumber);

    // 2. Generate unique identifiers
    const agentId = generateId('agent');
    const executionId = generateId('exec');
    const commandId = generateId('cmd');
    const correlationId = generateCorrelationId();
    const now = new Date().toISOString();

    const targetBranch =
      input.git?.targetBranch || `swarmdev/${agentId}`;
    const baseBranch = input.git?.baseBranch || repository.defaultBranch || 'main';

    // 3. Construct execution document
    const executionDoc: AgentExecutionDoc = {
      _id: executionId,
      agentId,
      executionId,
      projectId,
      repositoryId: repository._id,
      requestedBy: userId,
      commandId,
      correlationId,
      task: {
        type: resolvedTaskType,
        ...(resolvedIssueNumber ? { issueNumber: resolvedIssueNumber } : {}),
        title: derivedTitle,
        description: input.task.description,
      },
      git: {
        baseBranch,
        targetBranch,
      },
      agentConfig: {
        provider: input.agentConfig?.provider || 'configurable',
        model: input.agentConfig?.model || 'configurable',
      },
      executionConfig: {
        timeoutSeconds: input.execution?.timeoutSeconds || 1800,
        cpuLimit: input.execution?.cpuLimit || '1',
        memoryLimit: input.execution?.memoryLimit || '2Gi',
        additionalInstructions: input.execution?.additionalInstructions,
      },
      status: 'QUEUED',
      cancellationRequested: false,
      createdAt: now,
      queuedAt: now,
      updatedAt: now,
    };

    // 4. Persist in MongoDB BEFORE dispatching command
    const executionsCollection = getAgentExecutionsCollection();
    await executionsCollection.insertOne(executionDoc);

    // 5. Construct versioned CREATE_AGENT command
    const command: CreateAgentCommand = {
      schemaVersion: 1,
      commandId,
      correlationId,
      commandType: 'CREATE_AGENT',
      agentId,
      executionId,
      projectId,
      requestedBy: userId,
      repository: {
        repositoryId: repository._id,
        owner: repository.owner,
        name: repository.name,
        fullName: repository.fullName,
        defaultBranch: repository.defaultBranch,
        installationId,
      },
      task: {
        type: resolvedTaskType,
        ...(resolvedIssueNumber ? { issueNumber: resolvedIssueNumber } : {}),
        title: derivedTitle,
        description: input.task.description,
      },
      git: {
        baseBranch,
        targetBranch,
      },
      agentConfig: {
        provider: executionDoc.agentConfig.provider,
        model: executionDoc.agentConfig.model,
      },
      execution: {
        timeoutSeconds: executionDoc.executionConfig.timeoutSeconds,
        cpuLimit: executionDoc.executionConfig.cpuLimit,
        memoryLimit: executionDoc.executionConfig.memoryLimit,
        additionalInstructions: executionDoc.executionConfig.additionalInstructions,
      },
      createdAt: now,
    };

    // 6. Publish command to BullMQ
    try {
      await publishAgentCommand(command);
    } catch (err: unknown) {
      // Mark as failed in DB if queue publication fails
      await executionsCollection.updateOne(
        { _id: executionDoc._id },
        {
          $set: {
            status: 'FAILED',
            failureReason: `Failed to enqueue command: ${err instanceof Error ? err.message : String(err)}`,
            updatedAt: new Date().toISOString(),
          },
        }
      );
      throw err;
    }

    // 7. Audit log
    await createAuditLog({
      userId,
      serviceId: 'swarmdev-core',
      action: 'AGENT_EXECUTION_CREATED',
      resourceType: 'agentExecution',
      resourceId: executionId,
      metadata: { agentId, projectId, repositoryId: repository._id, commandId },
    });

    return executionDoc;
  }

  /**
   * Request cancellation of an agent execution
   */
  async requestCancellation(
    agentId: string,
    userId: string,
    input?: CancelAgentExecutionInput
  ): Promise<AgentExecutionDoc> {
    const executionsCollection = getAgentExecutionsCollection();
    const execution = await executionsCollection.findOne({ agentId });

    if (!execution) {
      throw new NotFoundError(`Agent execution not found: ${agentId}`);
    }

    if (isTerminalState(execution.status)) {
      throw new ConflictError(
        `Agent execution ${agentId} is already in terminal state '${execution.status}' and cannot be cancelled`
      );
    }

    if (execution.cancellationRequested) {
      return execution; // Already requested, idempotent
    }

    const now = new Date().toISOString();
    const commandId = generateId('cmd');
    const correlationId = generateCorrelationId();

    // Persist cancellationRequested
    await executionsCollection.updateOne(
      { _id: execution._id },
      {
        $set: {
          cancellationRequested: true,
          updatedAt: now,
        },
      }
    );

    // Publish CANCEL_AGENT command
    const cancelCommand: CancelAgentCommand = {
      schemaVersion: 1,
      commandId,
      correlationId,
      commandType: 'CANCEL_AGENT',
      agentId: execution.agentId,
      executionId: execution.executionId,
      projectId: execution.projectId,
      requestedBy: userId,
      reason: input?.reason || 'User requested cancellation',
      createdAt: now,
    };

    await publishAgentCommand(cancelCommand);

    await createAuditLog({
      userId,
      serviceId: 'swarmdev-core',
      action: 'AGENT_CANCELLATION_REQUESTED',
      resourceType: 'agentExecution',
      resourceId: execution.executionId,
      metadata: { agentId, commandId, reason: cancelCommand.reason },
    });

    const updated = await executionsCollection.findOne({ _id: execution._id });
    return updated!;
  }

  /**
   * Update execution status from Monitoring service
   */
  async updateStatusFromEvent(params: {
    eventId: string;
    agentId: string;
    executionId: string;
    correlationId: string;
    status: AgentStatus;
    timestamp: string;
    pullRequestUrl?: string;
    pullRequestNumber?: number;
    branchName?: string;
    commitSha?: string;
    failureReason?: string;
    metadata?: Record<string, unknown>;
  }): Promise<AgentExecutionDoc> {
    const executionsCollection = getAgentExecutionsCollection();
    const execution = await executionsCollection.findOne({
      $or: [{ executionId: params.executionId }, { agentId: params.agentId }],
    });

    if (!execution) {
      throw new NotFoundError(
        `Execution not found for agentId: ${params.agentId} / executionId: ${params.executionId}`
      );
    }

    // Validate state transition
    validateStateTransition(execution.status, params.status);

    const now = new Date().toISOString();
    const updateFields: Partial<AgentExecutionDoc> = {
      status: params.status,
      updatedAt: now,
    };

    if (params.status === 'RUNNING' && !execution.startedAt) {
      updateFields.startedAt = params.timestamp || now;
    }

    if (isTerminalState(params.status)) {
      updateFields.completedAt = params.timestamp || now;
    }

    if (params.pullRequestUrl) updateFields.pullRequestUrl = params.pullRequestUrl;
    if (params.pullRequestNumber) updateFields.pullRequestNumber = params.pullRequestNumber;
    if (params.branchName) updateFields.branchName = params.branchName;
    if (params.commitSha) updateFields.commitSha = params.commitSha;
    if (params.failureReason) updateFields.failureReason = params.failureReason;

    await executionsCollection.updateOne(
      { _id: execution._id },
      { $set: updateFields }
    );

    await createAuditLog({
      serviceId: 'swarmdev-monitoring',
      action: `AGENT_STATUS_${params.status}`,
      resourceType: 'agentExecution',
      resourceId: execution.executionId,
      metadata: {
        eventId: params.eventId,
        fromStatus: execution.status,
        toStatus: params.status,
        correlationId: params.correlationId,
      },
    });

    const updated = await executionsCollection.findOne({ _id: execution._id });
    return updated!;
  }

  async getExecution(agentId: string): Promise<AgentExecutionDoc | null> {
    return getAgentExecutionsCollection().findOne({
      $or: [{ agentId }, { executionId: agentId }],
    });
  }

  async listProjectExecutions(projectId: string): Promise<AgentExecutionDoc[]> {
    return getAgentExecutionsCollection()
      .find({ projectId })
      .sort({ createdAt: -1 })
      .toArray();
  }
}

export const agentService = new AgentService();
