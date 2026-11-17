import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { setCustomCommandQueue } from '../../src/queue/commandQueue.js';
import { setCustomRedisClient } from '../../src/queue/connection.js';
import { AgentCommand } from '../../src/queue/contracts/command.schema.js';

export class MockBullQueue {
  public jobs: Array<{ name: string; data: AgentCommand; opts?: any }> = [];

  async add(name: string, data: AgentCommand, opts?: any): Promise<any> {
    const job = {
      id: opts?.jobId || `job_${Date.now()}`,
      name,
      data,
      opts,
    };
    this.jobs.push(job);
    return job;
  }

  async close(): Promise<void> {
    this.jobs = [];
  }

  clear() {
    this.jobs = [];
  }
}

export class MockRedisClient {
  async ping(): Promise<string> {
    return 'PONG';
  }

  async quit(): Promise<string> {
    return 'OK';
  }
}

export function setupTestQueue(): MockBullQueue {
  const mockQueue = new MockBullQueue();
  const mockRedis = new MockRedisClient();

  setCustomCommandQueue(mockQueue as unknown as Queue<AgentCommand>);
  setCustomRedisClient(mockRedis as unknown as Redis);

  return mockQueue;
}
