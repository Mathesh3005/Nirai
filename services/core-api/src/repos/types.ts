import type { CaseStatus } from '../domain/caseStateMachine.js';
import type { UserRole } from '../middleware/auth.js';

export interface UserRecord {
  id: string;
  jurisdiction: string;
  phone: string;
  email: string | null;
  displayName: string;
  role: UserRole;
  badgeId: string | null;
  policeIdVerified: boolean;
  passwordHash: string | null;
  totpSecret: string | null;
}

export interface OtpChallengeRecord {
  id: string;
  phone: string;
  codeHash: string;
  attempts: number;
  expiresAt: Date;
  consumedAt: Date | null;
}

export interface OfficerRecord {
  userId: string;
  name: string;
  badgeId: string | null;
  onDuty: boolean;
  vehicle: string | null;
  location: { lat: number; lng: number } | null;
  lastHeartbeat: string;
  distanceKm?: number;
  etaSeconds?: number;
}

export interface CaseRecord {
  id: string;
  jurisdiction: string;
  idempotencyKey: string | null;
  reporterUserId: string | null;
  reporterName: string;
  reporterPhone: string;
  status: CaseStatus;
  location: { lat: number; lng: number };
  address: string;
  severityScore: number;
  assignedOfficerUserId: string | null;
  assignedOfficerName: string | null;
  etaSeconds: number | null;
  verificationNotes: string | null;
  cancelledBy: string | null;
  createdAt: string;
  resolvedAt: string | null;
}

export interface CaseEventRecord {
  seq: number;
  eventId: string;
  caseId: string;
  actorUserId: string | null;
  action: string;
  payload: Record<string, unknown>;
  prevHash: string;
  entryHash: string;
  createdAt: string;
}

export interface AuditVerificationResult {
  valid: boolean;
  checkedCount: number;
  brokenAtSeq: number | null;
  headHash: string | null;
}

export interface DroneEnrollmentRecord {
  id: string;
  droneId: string;
  jurisdiction: string;
  vehicleType: string;
  tokenHash: string;
  expiresAt: Date;
  consumedAt: Date | null;
}

export type MissionStatus = 'draft' | 'approved' | 'active' | 'completed' | 'aborted';

export interface MissionRecord {
  id: string;
  jurisdiction: string;
  caseId: string | null;
  droneId: string;
  status: MissionStatus;
  commandType: 'goto' | 'orbit';
  targetLocation: { lat: number; lng: number };
  altitudeM: number;
  speedMps: number;
  pilotInCommand: string;
  createdBy: string;
  lastCommandId: string | null;
  lastAckStatus: string | null;
  lastAckReason: string | null;
  approvalsCount: number;
  approverIds: string[];
  createdAt: string;
  updatedAt: string;
}

export interface ApprovalRecord {
  id: string;
  missionId: string;
  operatorId: string;
  airspaceWeatherHash: string;
  signature: string;
  publicKeyId: string;
  issuedAt: string;
  expiresAt: string;
}

export interface DroneRecord {
  id: string;
  jurisdiction: string;
  vehicleType: string;
  adapterName: string;
  adapterVersion: string;
  publicKeyPem: string;
  online: boolean;
  location: { lat: number; lng: number } | null;
  positionSource: 'gps' | 'sim';
  batteryPct: number;
  altitudeM: number;
  headingDeg: number;
  speedMps: number;
  flightState: string;
  capabilities: Record<string, unknown> | null;
  lastEvent: Record<string, unknown> | null;
  videoStream: Record<string, unknown> | null;
  lastTelemetryAt: string | null;
}

export interface CoreRepository {
  // Auth & Users
  findUserById(id: string): Promise<UserRecord | null>;
  findUserByPhone(phone: string): Promise<UserRecord | null>;
  findUserByEmail(email: string): Promise<UserRecord | null>;
  createCivilianUser(params: {
    phone: string;
    displayName: string;
    jurisdiction: string;
  }): Promise<UserRecord>;
  grantUserRole(params: {
    userId: string;
    role: UserRole;
    badgeId?: string | null;
    policeIdVerified: boolean;
  }): Promise<UserRecord | null>;
  createOtpChallenge(params: {
    phone: string;
    codeHash: string;
    expiresAt: Date;
  }): Promise<OtpChallengeRecord>;
  getLatestOtpChallenge(phone: string): Promise<OtpChallengeRecord | null>;
  incrementOtpAttempts(id: string): Promise<void>;
  consumeOtpChallenge(id: string): Promise<void>;

  // Cases & State Machine
  createOrGetSosCase(params: {
    jurisdiction: string;
    idempotencyKey: string;
    reporterUserId: string;
    reporterName: string;
    reporterPhone: string;
    lat: number;
    lng: number;
    address: string;
    severityScore: number;
  }): Promise<{ caseRecord: CaseRecord; created: boolean }>;
  listCases(jurisdiction: string): Promise<CaseRecord[]>;
  getCaseById(id: string): Promise<CaseRecord | null>;
  transitionCase(params: {
    caseId: string;
    actorUserId: string;
    actorRole: UserRole;
    nextStatus: CaseStatus;
    action: string;
    notes?: string;
    cancelledBy?: string;
    assignedOfficer?: { userId: string; name: string; etaSeconds: number };
    payload?: Record<string, unknown>;
  }): Promise<CaseRecord>;

  // Officers & Geo
  upsertOfficerLocation(params: {
    userId: string;
    jurisdiction: string;
    lat: number;
    lng: number;
    onDuty?: boolean;
  }): Promise<OfficerRecord | null>;
  setOfficerDuty(userId: string, onDuty: boolean): Promise<OfficerRecord | null>;
  getOfficerByUserId(userId: string): Promise<OfficerRecord | null>;
  findNearbyOnDutyOfficers(params: {
    jurisdiction: string;
    lat: number;
    lng: number;
    radiusMeters?: number;
  }): Promise<OfficerRecord[]>;
  countNearbyOptedInCivilians(params: {
    jurisdiction: string;
    lat: number;
    lng: number;
    radiusMeters: number;
  }): Promise<number>;

  // Audit Chain
  verifyAuditChain(): Promise<AuditVerificationResult>;

  // Drones & Telemetry (M3)
  createDroneEnrollment(params: {
    droneId: string;
    jurisdiction: string;
    vehicleType: string;
    tokenHash: string;
    createdBy: string;
    expiresAt: Date;
  }): Promise<DroneEnrollmentRecord>;
  completeDroneEnrollment(params: {
    tokenHash: string;
    dronePublicKeyPem: string;
    adapterName: string;
    adapterVersion: string;
  }): Promise<DroneRecord | null>;
  listDrones(jurisdiction: string): Promise<DroneRecord[]>;
  getDroneById(id: string): Promise<DroneRecord | null>;
  updateDroneCapabilities(
    droneId: string,
    params: {
      adapterName: string;
      adapterVersion: string;
      vehicleType: string;
      capabilities: Record<string, unknown>;
    }
  ): Promise<DroneRecord | null>;
  updateDroneTelemetry(
    droneId: string,
    params: {
      lat: number;
      lng: number;
      positionSource: 'gps' | 'sim';
      altitudeM: number;
      headingDeg: number;
      speedMps: number;
      batteryPct: number;
      flightState: string;
      timestamp: string;
    }
  ): Promise<DroneRecord | null>;
  recordDroneEvent(droneId: string, event: Record<string, unknown>): Promise<DroneRecord | null>;
  updateDroneVideo(droneId: string, video: Record<string, unknown>): Promise<DroneRecord | null>;
  setDroneOnline(droneId: string, online: boolean): Promise<DroneRecord | null>;

  // Missions, Airspace & Approval Gate (M4)
  findAirspaceZoneAtPoint(
    jurisdiction: string,
    lat: number,
    lng: number
  ): Promise<{ id: string; zoneType: 'green' | 'yellow' | 'red'; authority: string } | null>;
  createMission(params: {
    jurisdiction: string;
    caseId: string | null;
    droneId: string;
    commandType: 'goto' | 'orbit';
    lat: number;
    lng: number;
    altitudeM: number;
    speedMps: number;
    pilotInCommand: string;
    createdBy: string;
  }): Promise<MissionRecord>;
  listMissions(jurisdiction: string): Promise<MissionRecord[]>;
  getMissionById(id: string): Promise<MissionRecord | null>;
  recordMissionApproval(params: {
    missionId: string;
    operatorId: string;
    airspaceWeatherHash: string;
    signature: string;
    publicKeyId: string;
    issuedAt: string;
    expiresAt: string;
    approvalsRequired: number;
    commandId: string;
  }): Promise<{ mission: MissionRecord; approvedNow: boolean }>;
  recordMissionAck(params: {
    commandId: string;
    status: string;
    reason?: string;
  }): Promise<MissionRecord | null>;
  abortMission(missionId: string, actorUserId: string, reason: string): Promise<MissionRecord | null>;
  findActiveMissionByDroneId(droneId: string): Promise<MissionRecord | null>;
  systemTransitionCase(params: {
    caseId: string;
    actorKind: 'approval_gate' | 'drone_telemetry';
    nextStatus: CaseStatus;
    action: string;
    payload?: Record<string, unknown>;
  }): Promise<CaseRecord | null>;
}
