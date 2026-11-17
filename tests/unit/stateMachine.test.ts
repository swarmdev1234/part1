import { describe, it, expect } from 'vitest';
import {
  validateStateTransition,
  isTerminalState,
} from '../../src/modules/agents/agent.stateMachine.js';
import { InvalidStateTransitionError } from '../../src/utils/errors.js';

describe('Agent Lifecycle State Machine', () => {
  it('allows valid progressive transitions', () => {
    expect(() => validateStateTransition('CREATED', 'QUEUED')).not.toThrow();
    expect(() => validateStateTransition('QUEUED', 'PROVISIONING')).not.toThrow();
    expect(() => validateStateTransition('PROVISIONING', 'STARTING')).not.toThrow();
    expect(() => validateStateTransition('STARTING', 'RUNNING')).not.toThrow();
    expect(() => validateStateTransition('RUNNING', 'COMPLETED')).not.toThrow();
  });

  it('allows early failures and cancellations', () => {
    expect(() => validateStateTransition('QUEUED', 'FAILED')).not.toThrow();
    expect(() => validateStateTransition('QUEUED', 'CANCELLED')).not.toThrow();
    expect(() => validateStateTransition('PROVISIONING', 'TIMED_OUT')).not.toThrow();
    expect(() => validateStateTransition('RUNNING', 'CANCELLED')).not.toThrow();
    expect(() => validateStateTransition('RUNNING', 'FAILED')).not.toThrow();
    expect(() => validateStateTransition('RUNNING', 'TIMED_OUT')).not.toThrow();
  });

  it('allows idempotent self-transitions', () => {
    expect(() => validateStateTransition('RUNNING', 'RUNNING')).not.toThrow();
    expect(() => validateStateTransition('PROVISIONING', 'PROVISIONING')).not.toThrow();
  });

  it('prohibits transitions from terminal states', () => {
    expect(() => validateStateTransition('COMPLETED', 'RUNNING')).toThrow(
      InvalidStateTransitionError
    );
    expect(() => validateStateTransition('CANCELLED', 'RUNNING')).toThrow(
      InvalidStateTransitionError
    );
    expect(() => validateStateTransition('FAILED', 'COMPLETED')).toThrow(
      InvalidStateTransitionError
    );
    expect(() => validateStateTransition('TIMED_OUT', 'STARTING')).toThrow(
      InvalidStateTransitionError
    );
  });

  it('prohibits invalid backward transitions', () => {
    expect(() => validateStateTransition('RUNNING', 'QUEUED')).toThrow(
      InvalidStateTransitionError
    );
    expect(() => validateStateTransition('STARTING', 'PROVISIONING')).toThrow(
      InvalidStateTransitionError
    );
  });

  it('correctly identifies terminal states', () => {
    expect(isTerminalState('COMPLETED')).toBe(true);
    expect(isTerminalState('FAILED')).toBe(true);
    expect(isTerminalState('CANCELLED')).toBe(true);
    expect(isTerminalState('TIMED_OUT')).toBe(true);
    expect(isTerminalState('RUNNING')).toBe(false);
    expect(isTerminalState('QUEUED')).toBe(false);
  });
});
