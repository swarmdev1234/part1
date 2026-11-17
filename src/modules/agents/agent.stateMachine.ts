import { AgentStatus } from '../../database/models/types.js';
import { InvalidStateTransitionError } from '../../utils/errors.js';

export const TERMINAL_STATES: AgentStatus[] = [
  'COMPLETED',
  'FAILED',
  'CANCELLED',
  'TIMED_OUT',
];

export const VALID_TRANSITIONS: Record<AgentStatus, AgentStatus[]> = {
  CREATED: ['QUEUED', 'FAILED', 'CANCELLED'],
  QUEUED: ['PROVISIONING', 'FAILED', 'CANCELLED'],
  PROVISIONING: ['STARTING', 'FAILED', 'CANCELLED', 'TIMED_OUT'],
  STARTING: ['RUNNING', 'FAILED', 'CANCELLED', 'TIMED_OUT'],
  RUNNING: ['COMPLETED', 'FAILED', 'CANCELLED', 'TIMED_OUT'],
  COMPLETED: [],
  FAILED: [],
  CANCELLED: [],
  TIMED_OUT: [],
};

/**
 * Validate and verify whether a transition from currentStatus to nextStatus is allowed
 */
export function validateStateTransition(
  currentStatus: AgentStatus,
  nextStatus: AgentStatus
): boolean {
  // Idempotent update (same status received again)
  if (currentStatus === nextStatus) {
    return true;
  }

  // Terminal states cannot transition to any other state
  if (TERMINAL_STATES.includes(currentStatus)) {
    throw new InvalidStateTransitionError(
      `Cannot transition from terminal status '${currentStatus}' to '${nextStatus}'`
    );
  }

  const allowedNextStates = VALID_TRANSITIONS[currentStatus] || [];
  if (!allowedNextStates.includes(nextStatus)) {
    throw new InvalidStateTransitionError(
      `Invalid agent status transition from '${currentStatus}' to '${nextStatus}'. Allowed: [${allowedNextStates.join(
        ', '
      )}]`
    );
  }

  return true;
}

export function isTerminalState(status: AgentStatus): boolean {
  return TERMINAL_STATES.includes(status);
}
