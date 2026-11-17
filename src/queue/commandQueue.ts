import { Queue, JobsOptions } from 'bullmq';
import { env } from '../config/env.js';
import { getRedisConfig } from './connection.js';
import {
  AgentCommand,
  AgentCommandSchema,
  COMMAND_QUEUE_NAME,
} from './contracts/command.schema.js';
import { QueueError, ValidationError } from '../utils/errors.js';

let commandQueue: Queue<AgentCommand> | null = null;

export function getCommandQueue(): Queue<AgentCommand> {
  if (!commandQueue) {
    commandQueue = new Queue<AgentCommand>(COMMAND_QUEUE_NAME, {
      connection: getRedisConfig(),
      defaultJobOptions: {
        attempts: env.QUEUE_RETRY_ATTEMPTS,
        backoff: {
          type: 'exponential',
          delay: env.QUEUE_BACKOFF_DELAY_MS,
        },
        removeOnComplete: {
          age: 3600 * 24, // keep for 24h
          count: 5000,
        },
        removeOnFail: {
          age: 3600 * 24 * 7, // keep for 7 days
          count: 10000,
        },
      },
    });
  }
  return commandQueue;
}

export function setCustomCommandQueue(queue: Queue<AgentCommand>): void {
  commandQueue = queue;
}

export async function publishAgentCommand(command: AgentCommand): Promise<{ jobId: string }> {
  // Validate command against schema before publishing
  const parseResult = AgentCommandSchema.safeParse(command);
  if (!parseResult.success) {
    throw new ValidationError('Invalid agent command payload', parseResult.error.issues);
  }

  try {
    const queue = getCommandQueue();
    const jobOptions: JobsOptions = {
      jobId: command.commandId, // Deterministic deduplication
    };

    const job = await queue.add(command.commandType, command, jobOptions);
    return { jobId: job.id ?? command.commandId };
  } catch (err: unknown) {
    throw new QueueError(
      `Failed to publish command ${command.commandId} to queue ${COMMAND_QUEUE_NAME}: ${
        err instanceof Error ? err.message : String(err)
      }`
    );
  }
}

export async function closeCommandQueue(): Promise<void> {
  if (commandQueue) {
    await commandQueue.close();
    commandQueue = null;
  }
}
