import { Queue } from 'bullmq';
import { getRedisConfig } from './connection.js';
import { DEAD_LETTER_QUEUE_NAME } from './contracts/command.schema.js';
import { QueueError } from '../utils/errors.js';

let deadLetterQueue: Queue | null = null;

export interface DeadLetterPayload {
  sourceQueue: string;
  commandId?: string;
  correlationId?: string;
  payload: unknown;
  failedReason: string;
  attemptsMade: number;
  timestamp: string;
}

export function getDeadLetterQueue(): Queue {
  if (!deadLetterQueue) {
    deadLetterQueue = new Queue(DEAD_LETTER_QUEUE_NAME, {
      connection: getRedisConfig(),
      defaultJobOptions: {
        removeOnComplete: false,
        removeOnFail: false,
      },
    });
  }
  return deadLetterQueue;
}

export async function sendToDeadLetter(data: DeadLetterPayload): Promise<void> {
  try {
    const queue = getDeadLetterQueue();
    await queue.add('DEAD_LETTER_EVENT', data);
  } catch (err: unknown) {
    throw new QueueError(
      `Failed to send to dead letter queue: ${err instanceof Error ? err.message : String(err)}`
    );
  }
}

export async function closeDeadLetterQueue(): Promise<void> {
  if (deadLetterQueue) {
    await deadLetterQueue.close();
    deadLetterQueue = null;
  }
}
