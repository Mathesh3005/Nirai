import type { UserRole } from '../middleware/auth.js';

export type CaseStatus =
  | 'raised'
  | 'verifying'
  | 'unit_assigned'
  | 'drone_requested'
  | 'airborne'
  | 'on_scene'
  | 'resolved'
  | 'false_alarm';

export class InvalidTransitionError extends Error {
  readonly statusCode = 409;
  constructor(from: CaseStatus, to: CaseStatus) {
    super(`Invalid case state transition from '${from}' to '${to}'`);
  }
}

export class ForbiddenTransitionError extends Error {
  readonly statusCode = 403;
  constructor(message: string) {
    super(message);
  }
}

const ALLOWED_TRANSITIONS: Record<CaseStatus, ReadonlyArray<CaseStatus>> = {
  raised: ['verifying', 'false_alarm', 'resolved'],
  verifying: ['unit_assigned', 'false_alarm', 'resolved'],
  unit_assigned: ['drone_requested', 'false_alarm', 'resolved'],
  drone_requested: ['airborne', 'false_alarm', 'resolved'],
  airborne: ['on_scene', 'false_alarm', 'resolved'],
  on_scene: ['resolved', 'false_alarm'],
  resolved: [],
  false_alarm: []
};

export type TransitionActor =
  | { kind: 'user'; userId: string; role: UserRole; isReporter?: boolean }
  | { kind: 'approval_gate' }
  | { kind: 'drone_telemetry' };

export function assertValidCaseTransition(
  current: CaseStatus,
  next: CaseStatus,
  actor: TransitionActor
): void {
  const allowed = ALLOWED_TRANSITIONS[current] ?? [];
  if (!allowed.includes(next)) {
    throw new InvalidTransitionError(current, next);
  }

  if (next === 'airborne' && actor.kind !== 'approval_gate') {
    throw new ForbiddenTransitionError('Only the signed approval gate may transition a case to airborne');
  }

  if (next === 'on_scene' && actor.kind !== 'drone_telemetry') {
    throw new ForbiddenTransitionError('Only verified drone telemetry may transition a case to on_scene');
  }

  if (actor.kind !== 'user') return;

  if (next === 'verifying') {
    if (!['operator', 'supervisor', 'admin'].includes(actor.role)) {
      throw new ForbiddenTransitionError('Only operators or supervisors can verify a case');
    }
  } else if (next === 'unit_assigned') {
    if (!['operator', 'supervisor', 'admin', 'police'].includes(actor.role)) {
      throw new ForbiddenTransitionError('Insufficient role to assign an officer');
    }
  } else if (next === 'false_alarm') {
    const isPrivileged = ['operator', 'supervisor', 'admin'].includes(actor.role);
    if (!isPrivileged && !actor.isReporter) {
      throw new ForbiddenTransitionError('Only operators or the reporting citizen can cancel this case');
    }
  } else if (next === 'resolved') {
    if (!['operator', 'supervisor', 'admin', 'police'].includes(actor.role)) {
      throw new ForbiddenTransitionError('Insufficient role to resolve a case');
    }
  }
}
