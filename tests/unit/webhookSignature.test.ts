import { describe, it, expect } from 'vitest';
import crypto from 'crypto';
import { webhookService } from '../../src/modules/webhooks/webhook.service.js';
import { env } from '../../src/config/env.js';

describe('Webhook Signature Verification', () => {
  const secret = 'test_webhook_secret_key_123';
  env.GITHUB_WEBHOOK_SECRET = secret;
  const payload = JSON.stringify({ action: 'created', installation: { id: 12345 } });

  function generateSignature(body: string, sec: string = secret): string {
    const hmac = crypto.createHmac('sha256', sec);
    hmac.update(body);
    return `sha256=${hmac.digest('hex')}`;
  }

  it('validates a correct HMAC SHA-256 signature', () => {
    const validSig = generateSignature(payload);
    const result = webhookService.verifySignature(payload, validSig);
    expect(result).toBe(true);
  });

  it('rejects an incorrect signature', () => {
    const invalidSig = 'sha256=0000000000000000000000000000000000000000000000000000000000000000';
    const result = webhookService.verifySignature(payload, invalidSig);
    expect(result).toBe(false);
  });

  it('rejects signature generated with wrong secret', () => {
    const wrongSig = generateSignature(payload, 'wrong_secret_key');
    const result = webhookService.verifySignature(payload, wrongSig);
    expect(result).toBe(false);
  });

  it('rejects missing or empty signature', () => {
    expect(webhookService.verifySignature(payload, undefined)).toBe(false);
    expect(webhookService.verifySignature(payload, '')).toBe(false);
  });

  it('rejects tampered payload', () => {
    const validSig = generateSignature(payload);
    const tamperedPayload = JSON.stringify({ action: 'deleted', installation: { id: 12345 } });
    const result = webhookService.verifySignature(tamperedPayload, validSig);
    expect(result).toBe(false);
  });
});
