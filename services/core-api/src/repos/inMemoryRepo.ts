import crypto from 'node:crypto';
import {
  assertValidCaseTransition,
  type CaseStatus
} from '../domain/caseStateMachine.js';
import type { UserRole } from '../middleware/auth.js';
import { computeCaseEventHash, haversineKm } from '../security/crypto.js';
import {
  pointInPolygon,
  REFERENCE_AIRSPACE_ZONES
} from '../domain/preflight.js';
import type {
  ApprovalRecord,
  AuditVerificationResult,
  CaseEventRecord,
  CaseRecord,
  CoreRepository,
  DroneEnrollmentRecord,
  DroneRecord,
  MissionRecord,
  OfficerRecord,
  OtpChallengeRecord,
  UserRecord
} from './types.js';

const GENESIS_HASH = '0'.repeat(64);

export class InMemoryRepository implements CoreRepository {
  readonly users = new Map<string, UserRecord>();
  readonly otpChallenges: OtpChallengeRecord[] = [];
  readonly cases = new Map<string, CaseRecord>();
  readonly officers = new Map<string, OfficerRecord>();
  readonly caseEvents: CaseEventRecord[] = [];
  readonly droneEnrollments = new Map<string, DroneEnrollmentRecord>();
  readonly drones = new Map<string, DroneRecord>();
  readonly missions = new Map<string, MissionRecord>();
  readonly approvals: ApprovalRecord[] = [];
  private seqCounter = 0;

  seedUser(user: UserRecord) {
    this.users.set(user.id, user);
  }

  seedOfficer(officer: OfficerRecord) {
    this.officers.set(officer.userId, officer);
  }

  async findUserById(id: string) {
    return this.users.get(id) ?? null;
  }

  async findUserByPhone(phone: string) {
    for (const u of this.users.values()) {
      if (u.phone === phone) return u;
    }
    return null;
  }

  async findUserByEmail(email: string) {
    const target = email.toLowerCase();
    for (const u of this.users.values()) {
      if (u.email && u.email.toLowerCase() === target) return u;
    }
    return null;
  }

  async createCivilianUser(params: { phone: string; displayName: string; jurisdiction: string }) {
    const user: UserRecord = {
      id: crypto.randomUUID(),
      jurisdiction: params.jurisdiction,
      phone: params.phone,
      email: null,
      displayName: params.displayName,
      role: 'civilian',
      badgeId: null,
      policeIdVerified: false,
      passwordHash: null,
      totpSecret: null
    };
    this.users.set(user.id, user);
    return user;
  }

  async grantUserRole(params: {
    userId: string;
    role: UserRole;
    badgeId?: string | null;
    policeIdVerified: boolean;
  }) {
    const user = this.users.get(params.userId);
    if (!user) return null;
    const updated: UserRecord = {
      ...user,
      role: params.role,
      badgeId: params.badgeId ?? user.badgeId,
      policeIdVerified: params.policeIdVerified
    };
    this.users.set(user.id, updated);
    return updated;
  }

  async createOtpChallenge(params: { phone: string; codeHash: string; expiresAt: Date }) {
    const rec: OtpChallengeRecord = {
      id: crypto.randomUUID(),
      phone: params.phone,
      codeHash: params.codeHash,
      attempts: 0,
      expiresAt: params.expiresAt,
      consumedAt: null
    };
    this.otpChallenges.push(rec);
    return rec;
  }

  async getLatestOtpChallenge(phone: string) {
    for (let i = this.otpChallenges.length - 1; i >= 0; i--) {
      if (this.otpChallenges[i].phone === phone) return this.otpChallenges[i];
    }
    return null;
  }

  async incrementOtpAttempts(id: string) {
    const c = this.otpChallenges.find((x) => x.id === id);
    if (c) c.attempts += 1;
  }

  async consumeOtpChallenge(id: string) {
    const c = this.otpChallenges.find((x) => x.id === id);
    if (c) c.consumedAt = new Date();
  }

  private appendEvent(params: {
    caseId: string;
    actorUserId: string | null;
    action: string;
    payload: Record<string, unknown>;
  }) {
    const prevHash =
      this.caseEvents.length > 0 ? this.caseEvents[this.caseEvents.length - 1].entryHash : GENESIS_HASH;
    const createdAt = new Date().toISOString();
    const payloadJson = JSON.stringify(params.payload);
    const entryHash = computeCaseEventHash({
      prevHash,
      caseId: params.caseId,
      actorUserId: params.actorUserId,
      action: params.action,
      payloadJson,
      createdAtIso: createdAt
    });
    this.seqCounter += 1;
    this.caseEvents.push({
      seq: this.seqCounter,
      eventId: crypto.randomUUID(),
      caseId: params.caseId,
      actorUserId: params.actorUserId,
      action: params.action,
      payload: params.payload,
      prevHash,
      entryHash,
      createdAt
    });
  }

  async createOrGetSosCase(params: {
    jurisdiction: string;
    idempotencyKey: string;
    reporterUserId: string;
    reporterName: string;
    reporterPhone: string;
    lat: number;
    lng: number;
    address: string;
    severityScore: number;
  }) {
    for (const c of this.cases.values()) {
      if (c.idempotencyKey === params.idempotencyKey) {
        return { caseRecord: c, created: false };
      }
    }

    const caseRecord: CaseRecord = {
      id: crypto.randomUUID(),
      jurisdiction: params.jurisdiction,
      idempotencyKey: params.idempotencyKey,
      reporterUserId: params.reporterUserId,
      reporterName: params.reporterName,
      reporterPhone: params.reporterPhone,
      status: 'raised',
      location: { lat: params.lat, lng: params.lng },
      address: params.address,
      severityScore: params.severityScore,
      assignedOfficerUserId: null,
      assignedOfficerName: null,
      etaSeconds: null,
      verificationNotes: 'Pending operator verification call.',
      cancelledBy: null,
      createdAt: new Date().toISOString(),
      resolvedAt: null
    };
    this.cases.set(caseRecord.id, caseRecord);
    this.appendEvent({
      caseId: caseRecord.id,
      actorUserId: params.reporterUserId,
      action: 'SOS_TRIGGERED',
      payload: {
        status: 'raised',
        lat: params.lat,
        lng: params.lng,
        idempotencyKey: params.idempotencyKey
      }
    });
    return { caseRecord, created: true };
  }

  async listCases(jurisdiction: string) {
    return Array.from(this.cases.values())
      .filter((c) => c.jurisdiction === jurisdiction)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async getCaseById(id: string) {
    return this.cases.get(id) ?? null;
  }

  async transitionCase(params: {
    caseId: string;
    actorUserId: string;
    actorRole: UserRole;
    nextStatus: CaseStatus;
    action: string;
    notes?: string;
    cancelledBy?: string;
    assignedOfficer?: { userId: string; name: string; etaSeconds: number };
    payload?: Record<string, unknown>;
  }) {
    const current = this.cases.get(params.caseId);
    if (!current) {
      const err: any = new Error('Case not found');
      err.statusCode = 404;
      throw err;
    }

    assertValidCaseTransition(current.status, params.nextStatus, {
      kind: 'user',
      userId: params.actorUserId,
      role: params.actorRole,
      isReporter: current.reporterUserId === params.actorUserId
    });

    const updated: CaseRecord = {
      ...current,
      status: params.nextStatus,
      verificationNotes: params.notes ?? current.verificationNotes,
      cancelledBy: params.cancelledBy ?? current.cancelledBy,
      assignedOfficerUserId: params.assignedOfficer?.userId ?? current.assignedOfficerUserId,
      assignedOfficerName: params.assignedOfficer?.name ?? current.assignedOfficerName,
      etaSeconds: params.assignedOfficer?.etaSeconds ?? current.etaSeconds,
      resolvedAt: params.nextStatus === 'resolved' ? new Date().toISOString() : current.resolvedAt
    };
    this.cases.set(updated.id, updated);
    this.appendEvent({
      caseId: updated.id,
      actorUserId: params.actorUserId,
      action: params.action,
      payload: {
        from: current.status,
        to: params.nextStatus,
        ...(params.payload ?? {})
      }
    });
    return updated;
  }

  async upsertOfficerLocation(params: {
    userId: string;
    jurisdiction: string;
    lat: number;
    lng: number;
    onDuty?: boolean;
  }) {
    const user = this.users.get(params.userId);
    if (!user) return null;
    const prev = this.officers.get(params.userId);
    const updated: OfficerRecord = {
      userId: user.id,
      name: user.displayName,
      badgeId: user.badgeId,
      onDuty: params.onDuty ?? prev?.onDuty ?? true,
      vehicle: prev?.vehicle ?? 'Patrol Unit',
      location: { lat: params.lat, lng: params.lng },
      lastHeartbeat: new Date().toISOString()
    };
    this.officers.set(user.id, updated);
    return updated;
  }

  async setOfficerDuty(userId: string, onDuty: boolean) {
    const user = this.users.get(userId);
    if (!user) return null;
    const prev = this.officers.get(userId);
    const updated: OfficerRecord = {
      userId: user.id,
      name: user.displayName,
      badgeId: user.badgeId,
      onDuty,
      vehicle: prev?.vehicle ?? 'Patrol Unit',
      location: prev?.location ?? null,
      lastHeartbeat: new Date().toISOString()
    };
    this.officers.set(user.id, updated);
    return updated;
  }

  async getOfficerByUserId(userId: string) {
    return this.officers.get(userId) ?? null;
  }

  async findNearbyOnDutyOfficers(params: {
    jurisdiction: string;
    lat: number;
    lng: number;
    radiusMeters?: number;
  }) {
    const results: OfficerRecord[] = [];
    for (const o of this.officers.values()) {
      const user = this.users.get(o.userId);
      if (!user || user.jurisdiction !== params.jurisdiction) continue;
      if (!o.onDuty || !o.location) continue;
      const distKm = haversineKm(params.lat, params.lng, o.location.lat, o.location.lng);
      if (params.radiusMeters !== undefined && distKm * 1000 > params.radiusMeters) continue;
      results.push({
        ...o,
        distanceKm: Number(distKm.toFixed(3)),
        etaSeconds: Math.round(distKm * 120)
      });
    }
    return results.sort((a, b) => (a.distanceKm ?? 0) - (b.distanceKm ?? 0));
  }

  async countNearbyOptedInCivilians() {
    return 0;
  }

  async verifyAuditChain(): Promise<AuditVerificationResult> {
    let expectedPrev = GENESIS_HASH;
    for (const ev of this.caseEvents) {
      if (ev.prevHash !== expectedPrev) {
        return {
          valid: false,
          checkedCount: this.caseEvents.length,
          brokenAtSeq: ev.seq,
          headHash: null
        };
      }
      const computed = computeCaseEventHash({
        prevHash: ev.prevHash,
        caseId: ev.caseId,
        actorUserId: ev.actorUserId,
        action: ev.action,
        payloadJson: JSON.stringify(ev.payload),
        createdAtIso: ev.createdAt
      });
      if (computed !== ev.entryHash) {
        return {
          valid: false,
          checkedCount: this.caseEvents.length,
          brokenAtSeq: ev.seq,
          headHash: null
        };
      }
      expectedPrev = ev.entryHash;
    }
    return {
      valid: true,
      checkedCount: this.caseEvents.length,
      brokenAtSeq: null,
      headHash: this.caseEvents.length > 0 ? expectedPrev : GENESIS_HASH
    };
  }

  async createDroneEnrollment(params: {
    droneId: string;
    jurisdiction: string;
    vehicleType: string;
    tokenHash: string;
    createdBy: string;
    expiresAt: Date;
  }) {
    const rec: DroneEnrollmentRecord = {
      id: crypto.randomUUID(),
      droneId: params.droneId,
      jurisdiction: params.jurisdiction,
      vehicleType: params.vehicleType,
      tokenHash: params.tokenHash,
      expiresAt: params.expiresAt,
      consumedAt: null
    };
    this.droneEnrollments.set(params.tokenHash, rec);
    return rec;
  }

  async completeDroneEnrollment(params: {
    tokenHash: string;
    dronePublicKeyPem: string;
    adapterName: string;
    adapterVersion: string;
  }) {
    const rec = this.droneEnrollments.get(params.tokenHash);
    if (!rec || rec.consumedAt || rec.expiresAt.getTime() < Date.now()) {
      return null;
    }
    rec.consumedAt = new Date();
    const drone: DroneRecord = {
      id: rec.droneId,
      jurisdiction: rec.jurisdiction,
      vehicleType: rec.vehicleType,
      adapterName: params.adapterName,
      adapterVersion: params.adapterVersion,
      publicKeyPem: params.dronePublicKeyPem,
      online: false,
      location: null,
      positionSource: rec.vehicleType === 'phone_carried' ? 'gps' : 'sim',
      batteryPct: 100,
      altitudeM: 0,
      headingDeg: 0,
      speedMps: 0,
      flightState: 'idle',
      capabilities: null,
      lastEvent: null,
      videoStream: null,
      lastTelemetryAt: null
    };
    this.drones.set(drone.id, drone);
    return drone;
  }

  async listDrones(jurisdiction: string) {
    return Array.from(this.drones.values()).filter((d) => d.jurisdiction === jurisdiction);
  }

  async getDroneById(id: string) {
    return this.drones.get(id) ?? null;
  }

  async updateDroneCapabilities(
    droneId: string,
    params: {
      adapterName: string;
      adapterVersion: string;
      vehicleType: string;
      capabilities: Record<string, unknown>;
    }
  ) {
    const d = this.drones.get(droneId);
    if (!d) return null;
    const updated: DroneRecord = {
      ...d,
      adapterName: params.adapterName,
      adapterVersion: params.adapterVersion,
      vehicleType: params.vehicleType,
      capabilities: params.capabilities,
      online: true
    };
    this.drones.set(droneId, updated);
    return updated;
  }

  async updateDroneTelemetry(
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
  ) {
    const d = this.drones.get(droneId);
    if (!d) return null;
    const updated: DroneRecord = {
      ...d,
      location: { lat: params.lat, lng: params.lng },
      positionSource: params.positionSource,
      altitudeM: params.altitudeM,
      headingDeg: params.headingDeg,
      speedMps: params.speedMps,
      batteryPct: params.batteryPct,
      flightState: params.flightState,
      lastTelemetryAt: params.timestamp,
      online: true
    };
    this.drones.set(droneId, updated);
    return updated;
  }

  async recordDroneEvent(droneId: string, event: Record<string, unknown>) {
    const d = this.drones.get(droneId);
    if (!d) return null;
    const updated: DroneRecord = { ...d, lastEvent: event };
    this.drones.set(droneId, updated);
    return updated;
  }

  async updateDroneVideo(droneId: string, video: Record<string, unknown>) {
    const d = this.drones.get(droneId);
    if (!d) return null;
    const updated: DroneRecord = { ...d, videoStream: video };
    this.drones.set(droneId, updated);
    return updated;
  }

  async setDroneOnline(droneId: string, online: boolean) {
    const d = this.drones.get(droneId);
    if (!d) return null;
    const updated: DroneRecord = { ...d, online };
    this.drones.set(droneId, updated);
    return updated;
  }

  async findAirspaceZoneAtPoint(jurisdiction: string, lat: number, lng: number) {
    const matches = REFERENCE_AIRSPACE_ZONES.filter(
      (z) => z.jurisdiction === jurisdiction && pointInPolygon(lat, lng, z.polygon)
    );
    if (matches.length === 0) return null;
    matches.sort((a, b) => {
      const rank = (t: string) => (t === 'red' ? 1 : t === 'yellow' ? 2 : 3);
      return rank(a.zoneType) - rank(b.zoneType);
    });
    return {
      id: matches[0].id,
      zoneType: matches[0].zoneType,
      authority: matches[0].authority
    };
  }

  async createMission(params: {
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
  }) {
    const now = new Date().toISOString();
    const m: MissionRecord = {
      id: crypto.randomUUID(),
      jurisdiction: params.jurisdiction,
      caseId: params.caseId,
      droneId: params.droneId,
      status: 'draft',
      commandType: params.commandType,
      targetLocation: { lat: params.lat, lng: params.lng },
      altitudeM: params.altitudeM,
      speedMps: params.speedMps,
      pilotInCommand: params.pilotInCommand,
      createdBy: params.createdBy,
      lastCommandId: null,
      lastAckStatus: null,
      lastAckReason: null,
      approvalsCount: 0,
      approverIds: [],
      createdAt: now,
      updatedAt: now
    };
    this.missions.set(m.id, m);
    return m;
  }

  async listMissions(jurisdiction: string) {
    return Array.from(this.missions.values())
      .filter((m) => m.jurisdiction === jurisdiction)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async getMissionById(id: string) {
    return this.missions.get(id) ?? null;
  }

  async recordMissionApproval(params: {
    missionId: string;
    operatorId: string;
    airspaceWeatherHash: string;
    signature: string;
    publicKeyId: string;
    issuedAt: string;
    expiresAt: string;
    approvalsRequired: number;
    commandId: string;
  }) {
    const current = this.missions.get(params.missionId);
    if (!current) {
      const err: any = new Error('Mission not found');
      err.statusCode = 404;
      throw err;
    }
    if (current.status !== 'draft') {
      const err: any = new Error(`Mission cannot be approved from status '${current.status}'`);
      err.statusCode = 409;
      throw err;
    }
    if (current.approverIds.includes(params.operatorId)) {
      const err: any = new Error('Second approval must come from a different operator');
      err.statusCode = 409;
      throw err;
    }

    this.approvals.push({
      id: crypto.randomUUID(),
      missionId: params.missionId,
      operatorId: params.operatorId,
      airspaceWeatherHash: params.airspaceWeatherHash,
      signature: params.signature,
      publicKeyId: params.publicKeyId,
      issuedAt: params.issuedAt,
      expiresAt: params.expiresAt
    });

    const approverIds = [...current.approverIds, params.operatorId];
    const approvedNow = approverIds.length >= params.approvalsRequired;
    const updated: MissionRecord = {
      ...current,
      approverIds,
      approvalsCount: approverIds.length,
      status: approvedNow ? 'active' : 'draft',
      lastCommandId: approvedNow ? params.commandId : current.lastCommandId,
      updatedAt: new Date().toISOString()
    };
    this.missions.set(updated.id, updated);
    return { mission: updated, approvedNow };
  }

  async recordMissionAck(params: { commandId: string; status: string; reason?: string }) {
    for (const m of this.missions.values()) {
      if (m.lastCommandId === params.commandId) {
        const updated: MissionRecord = {
          ...m,
          lastAckStatus: params.status,
          lastAckReason: params.reason ?? m.lastAckReason,
          status: params.status === 'completed' ? 'completed' : m.status,
          updatedAt: new Date().toISOString()
        };
        this.missions.set(updated.id, updated);
        return updated;
      }
    }
    return null;
  }

  async abortMission(missionId: string, _actorUserId: string, reason: string) {
    const m = this.missions.get(missionId);
    if (!m || !['draft', 'approved', 'active'].includes(m.status)) return null;
    const updated: MissionRecord = {
      ...m,
      status: 'aborted',
      lastAckReason: reason,
      updatedAt: new Date().toISOString()
    };
    this.missions.set(updated.id, updated);
    return updated;
  }

  async findActiveMissionByDroneId(droneId: string) {
    for (const m of this.missions.values()) {
      if (m.droneId === droneId && (m.status === 'approved' || m.status === 'active')) {
        return m;
      }
    }
    return null;
  }

  async systemTransitionCase(params: {
    caseId: string;
    actorKind: 'approval_gate' | 'drone_telemetry';
    nextStatus: CaseStatus;
    action: string;
    payload?: Record<string, unknown>;
  }) {
    const current = this.cases.get(params.caseId);
    if (!current) return null;
    assertValidCaseTransition(current.status, params.nextStatus, { kind: params.actorKind });
    const updated: CaseRecord = {
      ...current,
      status: params.nextStatus
    };
    this.cases.set(updated.id, updated);
    this.appendEvent({
      caseId: updated.id,
      actorUserId: null,
      action: params.action,
      payload: {
        from: current.status,
        to: params.nextStatus,
        ...(params.payload ?? {})
      }
    });
    return updated;
  }
}
