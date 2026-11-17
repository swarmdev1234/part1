import { z } from 'zod';
import dotenv from 'dotenv';

// Load .env file
dotenv.config();

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().default(3000),
  HOST: z.string().default('0.0.0.0'),

  // MongoDB configuration
  MONGODB_URI: z.string().default('mongodb://127.0.0.1:27017/swarmdev_core'),
  MONGODB_DB_NAME: z.string().default('swarmdev_core'),

  // Redis configuration
  REDIS_HOST: z.string().default('127.0.0.1'),
  REDIS_PORT: z.coerce.number().default(6379),
  REDIS_PASSWORD: z.string().optional(),
  REDIS_TLS: z.coerce.boolean().default(false),

  // GitHub App credentials
  GITHUB_APP_ID: z.string().optional().default(''),
  GITHUB_APP_PRIVATE_KEY: z.string().optional().default(''),
  GITHUB_WEBHOOK_SECRET: z.string().default('swarmdev_webhook_secret_development'),
  GITHUB_APP_NAME: z.string().default('SwarmDev App'),
  GITHUB_APP_SLUG: z.string().default('swarmdev-app'),
  GITHUB_MOCK_MODE: z.coerce.boolean().default(false),

  // Internal Service-to-Service Authentication Tokens
  BFF_SERVICE_TOKEN: z.string().default('swarmdev_bff_internal_token_secret'),
  AOL_SERVICE_TOKEN: z.string().default('swarmdev_aol_internal_token_secret'),
  MONITORING_SERVICE_TOKEN: z.string().default('swarmdev_monitoring_internal_token_secret'),

  // Security & HTTP settings
  CORS_ORIGIN: z.string().default('*'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  RATE_LIMIT_MAX: z.coerce.number().default(200),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().default(60000),

  // Queue retry settings
  QUEUE_RETRY_ATTEMPTS: z.coerce.number().default(3),
  QUEUE_BACKOFF_DELAY_MS: z.coerce.number().default(1000),
});

export type Env = z.infer<typeof envSchema>;

function parseEnv(): Env {
  const result = envSchema.safeParse(process.env);
  if (!result.success) {
    console.error('Invalid environment configuration:', result.error.format());
    throw new Error(`Environment validation failed: ${JSON.stringify(result.error.issues)}`);
  }

  const env = result.data;

  // If private key is missing or empty, auto-enable mock mode in development/test unless explicitly disabled
  if ((!env.GITHUB_APP_ID || !env.GITHUB_APP_PRIVATE_KEY) && env.NODE_ENV !== 'production') {
    env.GITHUB_MOCK_MODE = true;
  }

  return env;
}

export const env = parseEnv();
