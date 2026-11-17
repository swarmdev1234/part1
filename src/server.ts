import { buildApp } from './app.js';
import { env } from './config/env.js';
import { connectMongo, closeMongo } from './database/connection.js';
import { createIndexes } from './database/indexes.js';
import { closeRedis } from './queue/connection.js';
import { closeCommandQueue } from './queue/commandQueue.js';
import { closeDeadLetterQueue } from './queue/deadLetterQueue.js';

async function startServer() {
  try {
    console.log(`Starting SwarmDev Core Backend [environment: ${env.NODE_ENV}]...`);

    // Connect to MongoDB
    console.log('Connecting to MongoDB...');
    await connectMongo();
    console.log('Connected to MongoDB. Creating indexes...');
    await createIndexes();
    console.log('MongoDB indexes created successfully.');

    // Build and start Fastify application
    const app = await buildApp();

    await app.listen({
      port: env.PORT,
      host: env.HOST,
    });

    console.log(`SwarmDev Core Backend running at http://${env.HOST}:${env.PORT}`);
    console.log(`OpenAPI Swagger documentation available at http://${env.HOST}:${env.PORT}/docs`);

    // Graceful shutdown handling
    const shutdown = async (signal: string) => {
      console.log(`Received ${signal}. Initiating graceful shutdown...`);

      try {
        await app.close();
        console.log('Fastify HTTP server closed.');

        await closeCommandQueue();
        await closeDeadLetterQueue();
        console.log('BullMQ queues closed.');

        await closeRedis();
        console.log('Redis connection closed.');

        await closeMongo();
        console.log('MongoDB connection closed.');

        console.log('Graceful shutdown completed successfully.');
        process.exit(0);
      } catch (err) {
        console.error('Error during shutdown:', err);
        process.exit(1);
      }
    };

    process.on('SIGTERM', () => shutdown('SIGTERM'));
    process.on('SIGINT', () => shutdown('SIGINT'));
  } catch (err) {
    console.error('Fatal error during server startup:', err);
    process.exit(1);
  }
}

// Only start when executed directly
if (process.argv[1]?.endsWith('server.ts') || process.argv[1]?.endsWith('server.js')) {
  startServer();
}
