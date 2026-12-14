import crypto from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import {
  assertValidCaseTransition,
  type CaseStatus
} from '../domain/caseStateMachine.js';
import type { UserRole } from '../middleware/auth.js';
import { computeCaseEventHash, haversineKm } from '../security/crypto.js';
import type {
  AuditVerificationResult,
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

function mapUser(row: any): UserRecord {
  return {
    id: row.id,
    jurisdiction: row.jurisdiction,
    phone: row.phone_number,
    email: row.email ?? null,
    displayName: row.display_name,
    role: row.role,
    badgeId: row.badge_id ?? null,
    policeIdVerified: Boolean(row.police_id_verified),
    passwordHash: row.password_hash ?? null,
    totpSecret: row.totp_secret_enc ?? null
  };
}

function mapCase(row: any): CaseRecord {
  return {
    id: row.id,
    jurisdiction: row.jurisdiction,
    idempotencyKey: row.idempotency_key ?? null,
    reporterUserId: row.reporter_user_id ?? null,
    reporterName: row.reporter_name ?? 'Anonymous Citizen',
    reporterPhone: row.reporter_phone ?? '',
    status: row.status,
    location: {
      lat: Number(row.lat),
      lng: Number(row.lng)
    },
    address: row.address_text ?? '',
    severityScore: Number(row.severity_score ?? 3),
    assignedOfficerUserId: row.assigned_officer_id ?? null,
    assignedOfficerName: row.assigned_officer_name ?? null,
    etaSeconds: row.eta_seconds !== null && row.eta_seconds !== undefined ? Number(row.eta_seconds) : null,
    verificationNotes: row.verification_notes ?? null,
    cancelledBy: row.cancelled_by ?? null,
    createdAt: new Date(row.created_at).toISOString(),
    resolvedAt: row.resolved_at ? new Date(row.resolved_at).toISOString() : null
  };
}

function mapDrone(row: any): DroneRecord {
  return {
    id: row.id,
    jurisdiction: row.jurisdiction,
    vehicleType: row.vehicle_type,
    adapterName: row.adapter_name,
    adapterVersion: row.adapter_version,
    publicKeyPem: row.public_key_pem,
    online: Boolean(row.online),
    location:
      row.lat !== null && row.lat !== undefined && row.lng !== null && row.lng !== undefined
        ? { lat: Number(row.lat), lng: Number(row.lng) }
        : null,
    positionSource: row.position_source === 'gps' ? 'gps' : 'sim',
    batteryPct: Number(row.battery_pct ?? 100),
    altitudeM: Number(row.altitude_m ?? 0),
    headingDeg: Number(row.heading_deg ?? 0),
    speedMps: Number(row.speed_mps ?? 0),
    flightState: row.flight_state ?? 'idle',
    capabilities: row.capabilities_json ?? null,
    lastEvent: row.last_event_json ?? null,
    videoStream: row.video_stream_json ?? null,
    lastTelemetryAt: row.last_telemetry_at ? new Date(row.last_telemetry_at).toISOString() : null
  };
}

const DRONE_SELECT = `
  id, jurisdiction, vehicle_type, adapter_name, adapter_version, public_key_pem,
  online, ST_Y(last_position::geometry) AS lat, ST_X(last_position::geometry) AS lng,
  position_source, battery_pct, altitude_m, heading_deg, speed_mps, flight_state,
  capabilities_json, last_event_json, video_stream_json, last_telemetry_at
`;

function mapMission(row: any): MissionRecord {
  const approverIds: string[] = Array.isArray(row.approver_ids)
    ? row.approver_ids.filter(Boolean)
    : [];
  return {
    id: row.id,
    jurisdiction: row.jurisdiction,
    caseId: row.case_id ?? null,
    droneId: row.drone_id,
    status: row.status,
    commandType: row.command_type === 'orbit' ? 'orbit' : 'goto',
    targetLocation: { lat: Number(row.lat), lng: Number(row.lng) },
    altitudeM: Number(row.altitude_m ?? 40),
    speedMps: Number(row.speed_mps ?? 10),
    pilotInCommand: row.pilot_in_command ?? 'Unassigned',
    createdBy: row.created_by,
    lastCommandId: row.last_command_id ?? null,
    lastAckStatus: row.last_ack_status ?? null,
    lastAckReason: row.last_ack_reason ?? null,
    approvalsCount: approverIds.length,
    approverIds,
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString()
  };
}

const MISSION_SELECT = `
  m.id, m.jurisdiction, m.case_id, m.drone_id, m.status, m.command_type,
  ST_Y(m.target_location::geometry) AS lat,
  ST_X(m.target_location::geometry) AS lng,
  m.altitude_m, m.speed_mps, m.pilot_in_command, m.created_by,
  m.last_command_id, m.last_ack_status, m.last_ack_reason,
  m.created_at, m.updated_at,
  COALESCE(ARRAY_AGG(a.operator_id) FILTER (WHERE a.operator_id IS NOT NULL), '{}') AS approver_ids
`;

const CASE_SELECT = `
  c.id, c.jurisdiction, c.idempotency_key, c.reporter_user_id,
  c.reporter_name, c.reporter_phone, c.status,
  ST_Y(c.trigger_location::geometry) AS lat,
  ST_X(c.trigger_location::geometry) AS lng,
  c.address_text, c.severity_score,
  c.assigned_officer_id, c.assigned_officer_name, c.eta_seconds,
  c.verification_notes, c.cancelled_by, c.created_at, c.resolved_at
`;

async function appendHashedEvent(
  client: PoolClient,
  params: {
    caseId: string;
    actorUserId: string | null;
    action: string;
    payload: Record<string, unknown>;
  }
) {
  await client.query('LOCK TABLE case_events IN EXCLUSIVE MODE');
  const tail = await client.query<{ entry_hash: string }>(
    'SELECT entry_hash FROM case_events ORDER BY seq DESC LIMIT 1'
  );
  const prevHash = tail.rows[0]?.entry_hash ?? GENESIS_HASH;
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

  await client.query(
    `INSERT INTO case_events (event_id, case_id, actor_user_id, action, payload, prev_hash, entry_hash, created_at)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8)`,
    [
      crypto.randomUUID(),
      params.caseId,
      params.actorUserId,
      params.action,
      payloadJson,
      prevHash,
      entryHash,
      createdAt
    ]
  );

  await client.query(
    `INSERT INTO outbox_events (topic, payload) VALUES ($1, $2::jsonb)`,
    [`case.${params.action.toLowerCase()}`, JSON.stringify({ caseId: params.caseId, ...params.payload })]
  );
}

export function createPgRepository(pool: Pool): CoreRepository {
  return {
    async findUserById(id) {
      const res = await pool.query('SELECT * FROM users WHERE id = $1 LIMIT 1', [id]);
      return res.rows[0] ? mapUser(res.rows[0]) : null;
    },

    async findUserByPhone(phone) {
      const res = await pool.query('SELECT * FROM users WHERE phone_number = $1 LIMIT 1', [phone]);
      return res.rows[0] ? mapUser(res.rows[0]) : null;
    },

    async findUserByEmail(email) {
      const res = await pool.query('SELECT * FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1', [email]);
      return res.rows[0] ? mapUser(res.rows[0]) : null;
    },

    async createCivilianUser({ phone, displayName, jurisdiction }) {
      const res = await pool.query(
        `INSERT INTO users (phone_number, display_name, jurisdiction, role, police_id_verified)
         VALUES ($1, $2, $3, 'civilian', FALSE)
         RETURNING *`,
        [phone, displayName, jurisdiction]
      );
      return mapUser(res.rows[0]);
    },

    async grantUserRole({ userId, role, badgeId, policeIdVerified }) {
      const res = await pool.query(
        `UPDATE users
         SET role = $2, badge_id = COALESCE($3, badge_id), police_id_verified = $4, updated_at = NOW()
         WHERE id = $1
         RETURNING *`,
        [userId, role, badgeId ?? null, policeIdVerified]
      );
      return res.rows[0] ? mapUser(res.rows[0]) : null;
    },

    async createOtpChallenge({ phone, codeHash, expiresAt }) {
      const res = await pool.query(
        `INSERT INTO otp_challenges (phone_number, code_hash, expires_at)
         VALUES ($1, $2, $3)
         RETURNING *`,
        [phone, codeHash, expiresAt]
      );
      const r = res.rows[0];
      return {
        id: r.id,
        phone: r.phone_number,
        codeHash: r.code_hash,
        attempts: r.attempts,
        expiresAt: new Date(r.expires_at),
        consumedAt: r.consumed_at ? new Date(r.consumed_at) : null
      };
    },

    async getLatestOtpChallenge(phone): Promise<OtpChallengeRecord | null> {
      const res = await pool.query(
        `SELECT * FROM otp_challenges WHERE phone_number = $1 ORDER BY created_at DESC LIMIT 1`,
        [phone]
      );
      if (!res.rows[0]) return null;
      const r = res.rows[0];
      return {
        id: r.id,
        phone: r.phone_number,
        codeHash: r.code_hash,
        attempts: r.attempts,
        expiresAt: new Date(r.expires_at),
        consumedAt: r.consumed_at ? new Date(r.consumed_at) : null
      };
    },

    async incrementOtpAttempts(id) {
      await pool.query('UPDATE otp_challenges SET attempts = attempts + 1 WHERE id = $1', [id]);
    },

    async consumeOtpChallenge(id) {
      await pool.query('UPDATE otp_challenges SET consumed_at = NOW() WHERE id = $1', [id]);
    },

    async createOrGetSosCase(params) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const existing = await client.query(
          `SELECT ${CASE_SELECT} FROM cases c WHERE c.idempotency_key = $1 LIMIT 1`,
          [params.idempotencyKey]
        );
        if (existing.rows[0]) {
          await client.query('COMMIT');
          return { caseRecord: mapCase(existing.rows[0]), created: false };
        }

        const inserted = await client.query(
          `INSERT INTO cases (
             jurisdiction, idempotency_key, reporter_user_id, reporter_name, reporter_phone,
             status, trigger_location, address_text, severity_score
           )
           VALUES ($1, $2, $3, $4, $5, 'raised', ST_SetSRID(ST_MakePoint($6, $7), 4326)::geography, $8, $9)
           RETURNING id`,
          [
            params.jurisdiction,
            params.idempotencyKey,
            params.reporterUserId,
            params.reporterName,
            params.reporterPhone,
            params.lng,
            params.lat,
            params.address,
            params.severityScore
          ]
        );
        const caseId = inserted.rows[0].id;
        await appendHashedEvent(client, {
          caseId,
          actorUserId: params.reporterUserId,
          action: 'SOS_TRIGGERED',
          payload: {
            status: 'raised',
            lat: params.lat,
            lng: params.lng,
            idempotencyKey: params.idempotencyKey
          }
        });

        const full = await client.query(`SELECT ${CASE_SELECT} FROM cases c WHERE c.id = $1`, [caseId]);
        await client.query('COMMIT');
        return { caseRecord: mapCase(full.rows[0]), created: true };
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    },

    async listCases(jurisdiction) {
      const res = await pool.query(
        `SELECT ${CASE_SELECT} FROM cases c WHERE c.jurisdiction = $1 ORDER BY c.created_at DESC`,
        [jurisdiction]
      );
      return res.rows.map(mapCase);
    },

    async getCaseById(id) {
      const res = await pool.query(`SELECT ${CASE_SELECT} FROM cases c WHERE c.id = $1 LIMIT 1`, [id]);
      return res.rows[0] ? mapCase(res.rows[0]) : null;
    },

    async transitionCase(params) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const currentRes = await client.query(
          `SELECT ${CASE_SELECT} FROM cases c WHERE c.id = $1 FOR UPDATE`,
          [params.caseId]
        );
        if (!currentRes.rows[0]) {
          const err: any = new Error('Case not found');
          err.statusCode = 404;
          throw err;
        }
        const current = mapCase(currentRes.rows[0]);

        assertValidCaseTransition(current.status as CaseStatus, params.nextStatus, {
          kind: 'user',
          userId: params.actorUserId,
          role: params.actorRole,
          isReporter: current.reporterUserId === params.actorUserId
        });

        const resolvedAt = params.nextStatus === 'resolved' ? new Date().toISOString() : current.resolvedAt;
        await client.query(
          `UPDATE cases
           SET status = $2,
               verification_notes = COALESCE($3, verification_notes),
               cancelled_by = COALESCE($4, cancelled_by),
               assigned_officer_id = COALESCE($5, assigned_officer_id),
               assigned_officer_name = COALESCE($6, assigned_officer_name),
               eta_seconds = COALESCE($7, eta_seconds),
               resolved_at = $8
           WHERE id = $1`,
          [
            params.caseId,
            params.nextStatus,
            params.notes ?? null,
            params.cancelledBy ?? null,
            params.assignedOfficer?.userId ?? null,
            params.assignedOfficer?.name ?? null,
            params.assignedOfficer?.etaSeconds ?? null,
            resolvedAt
          ]
        );

        await appendHashedEvent(client, {
          caseId: params.caseId,
          actorUserId: params.actorUserId,
          action: params.action,
          payload: {
            from: current.status,
            to: params.nextStatus,
            ...(params.payload ?? {})
          }
        });

        const updatedRes = await client.query(`SELECT ${CASE_SELECT} FROM cases c WHERE c.id = $1`, [
          params.caseId
        ]);
        await client.query('COMMIT');
        return mapCase(updatedRes.rows[0]);
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    },

    async upsertOfficerLocation({ userId, jurisdiction, lat, lng, onDuty }) {
      const user = await this.findUserById(userId);
      if (!user) return null;

      await pool.query(
        `INSERT INTO officer_status (user_id, jurisdiction, on_duty, current_location, last_heartbeat_at)
         VALUES ($1, $2, COALESCE($3, TRUE), ST_SetSRID(ST_MakePoint($4, $5), 4326)::geography, NOW())
         ON CONFLICT (user_id) DO UPDATE
         SET current_location = EXCLUDED.current_location,
             on_duty = COALESCE($3, officer_status.on_duty),
             last_heartbeat_at = NOW()`,
        [userId, jurisdiction, onDuty ?? null, lng, lat]
      );
      return this.getOfficerByUserId(userId);
    },

    async setOfficerDuty(userId, onDuty) {
      const user = await this.findUserById(userId);
      if (!user) return null;
      await pool.query(
        `INSERT INTO officer_status (user_id, jurisdiction, on_duty, last_heartbeat_at)
         VALUES ($1, $2, $3, NOW())
         ON CONFLICT (user_id) DO UPDATE
         SET on_duty = $3, last_heartbeat_at = NOW()`,
        [userId, user.jurisdiction, onDuty]
      );
      return this.getOfficerByUserId(userId);
    },

    async getOfficerByUserId(userId): Promise<OfficerRecord | null> {
      const res = await pool.query(
        `SELECT u.id AS user_id, u.display_name, u.badge_id, o.on_duty, o.vehicle_label,
                ST_Y(o.current_location::geometry) AS lat,
                ST_X(o.current_location::geometry) AS lng,
                o.last_heartbeat_at
         FROM users u
         LEFT JOIN officer_status o ON o.user_id = u.id
         WHERE u.id = $1 AND u.role IN ('police', 'operator', 'supervisor', 'admin')
         LIMIT 1`,
        [userId]
      );
      if (!res.rows[0]) return null;
      const r = res.rows[0];
      return {
        userId: r.user_id,
        name: r.display_name,
        badgeId: r.badge_id,
        onDuty: Boolean(r.on_duty),
        vehicle: r.vehicle_label ?? null,
        location: r.lat !== null && r.lng !== null ? { lat: Number(r.lat), lng: Number(r.lng) } : null,
        lastHeartbeat: r.last_heartbeat_at ? new Date(r.last_heartbeat_at).toISOString() : new Date().toISOString()
      };
    },

    async findNearbyOnDutyOfficers({ jurisdiction, lat, lng, radiusMeters }) {
      const params: unknown[] = [jurisdiction, lng, lat];
      let filter = `u.jurisdiction = $1 AND o.on_duty = TRUE AND o.current_location IS NOT NULL`;
      if (radiusMeters !== undefined) {
        params.push(radiusMeters);
        filter += ` AND ST_DWithin(o.current_location, ST_SetSRID(ST_MakePoint($2, $3), 4326)::geography, $4)`;
      }

      const res = await pool.query(
        `SELECT u.id AS user_id, u.display_name, u.badge_id, o.on_duty, o.vehicle_label,
                ST_Y(o.current_location::geometry) AS lat,
                ST_X(o.current_location::geometry) AS lng,
                o.last_heartbeat_at,
                ST_Distance(o.current_location, ST_SetSRID(ST_MakePoint($2, $3), 4326)::geography) AS dist_m
         FROM officer_status o
         JOIN users u ON u.id = o.user_id
         WHERE ${filter}
         ORDER BY dist_m ASC`,
        params
      );

      return res.rows.map((r) => {
        const distKm = Number((Number(r.dist_m) / 1000).toFixed(3));
        return {
          userId: r.user_id,
          name: r.display_name,
          badgeId: r.badge_id,
          onDuty: Boolean(r.on_duty),
          vehicle: r.vehicle_label ?? null,
          location: { lat: Number(r.lat), lng: Number(r.lng) },
          lastHeartbeat: new Date(r.last_heartbeat_at).toISOString(),
          distanceKm: distKm,
          etaSeconds: Math.round(distKm * 120)
        };
      });
    },

    async countNearbyOptedInCivilians() {
      // Civilian live proximity location table arrives with consent opt-in in a later slice; never fabricate with Math.random()
      return 0;
    },

    async verifyAuditChain(): Promise<AuditVerificationResult> {
      const res = await pool.query(
        'SELECT seq, case_id, actor_user_id, action, payload, prev_hash, entry_hash, created_at FROM case_events ORDER BY seq ASC'
      );
      let expectedPrev = GENESIS_HASH;
      for (const r of res.rows) {
        if (r.prev_hash !== expectedPrev) {
          return {
            valid: false,
            checkedCount: res.rows.length,
            brokenAtSeq: Number(r.seq),
            headHash: null
          };
        }
        const computed = computeCaseEventHash({
          prevHash: r.prev_hash,
          caseId: r.case_id,
          actorUserId: r.actor_user_id,
          action: r.action,
          payloadJson: JSON.stringify(r.payload),
          createdAtIso: new Date(r.created_at).toISOString()
        });
        if (computed !== r.entry_hash) {
          return {
            valid: false,
            checkedCount: res.rows.length,
            brokenAtSeq: Number(r.seq),
            headHash: null
          };
        }
        expectedPrev = r.entry_hash;
      }
      return {
        valid: true,
        checkedCount: res.rows.length,
        brokenAtSeq: null,
        headHash: res.rows.length > 0 ? expectedPrev : GENESIS_HASH
      };
    },

    async createDroneEnrollment(params): Promise<DroneEnrollmentRecord> {
      const res = await pool.query(
        `INSERT INTO drone_enrollments (drone_id, jurisdiction, vehicle_type, token_hash, created_by, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING *`,
        [
          params.droneId,
          params.jurisdiction,
          params.vehicleType,
          params.tokenHash,
          params.createdBy,
          params.expiresAt
        ]
      );
      const r = res.rows[0];
      return {
        id: r.id,
        droneId: r.drone_id,
        jurisdiction: r.jurisdiction,
        vehicleType: r.vehicle_type,
        tokenHash: r.token_hash,
        expiresAt: new Date(r.expires_at),
        consumedAt: r.consumed_at ? new Date(r.consumed_at) : null
      };
    },

    async completeDroneEnrollment({ tokenHash, dronePublicKeyPem, adapterName, adapterVersion }) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const res = await client.query(
          `SELECT * FROM drone_enrollments
           WHERE token_hash = $1 AND consumed_at IS NULL AND expires_at > NOW()
           FOR UPDATE`,
          [tokenHash]
        );
        if (!res.rows[0]) {
          await client.query('ROLLBACK');
          return null;
        }
        const enr = res.rows[0];
        await client.query('UPDATE drone_enrollments SET consumed_at = NOW() WHERE id = $1', [enr.id]);

        const droneRes = await client.query(
          `INSERT INTO drones (id, jurisdiction, vehicle_type, adapter_name, adapter_version, public_key_pem, online)
           VALUES ($1, $2, $3, $4, $5, $6, FALSE)
           ON CONFLICT (id) DO UPDATE
           SET jurisdiction = EXCLUDED.jurisdiction,
               vehicle_type = EXCLUDED.vehicle_type,
               adapter_name = EXCLUDED.adapter_name,
               adapter_version = EXCLUDED.adapter_version,
               public_key_pem = EXCLUDED.public_key_pem
           RETURNING ${DRONE_SELECT}`,
          [enr.drone_id, enr.jurisdiction, enr.vehicle_type, adapterName, adapterVersion, dronePublicKeyPem]
        );
        await client.query('COMMIT');
        return mapDrone(droneRes.rows[0]);
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    },

    async listDrones(jurisdiction) {
      const res = await pool.query(
        `SELECT ${DRONE_SELECT} FROM drones WHERE jurisdiction = $1 ORDER BY id ASC`,
        [jurisdiction]
      );
      return res.rows.map(mapDrone);
    },

    async getDroneById(id) {
      const res = await pool.query(`SELECT ${DRONE_SELECT} FROM drones WHERE id = $1 LIMIT 1`, [id]);
      return res.rows[0] ? mapDrone(res.rows[0]) : null;
    },

    async updateDroneCapabilities(droneId, params) {
      const res = await pool.query(
        `UPDATE drones
         SET adapter_name = $2, adapter_version = $3, vehicle_type = $4, capabilities_json = $5::jsonb, online = TRUE
         WHERE id = $1
         RETURNING ${DRONE_SELECT}`,
        [droneId, params.adapterName, params.adapterVersion, params.vehicleType, JSON.stringify(params.capabilities)]
      );
      return res.rows[0] ? mapDrone(res.rows[0]) : null;
    },

    async updateDroneTelemetry(droneId, params) {
      const res = await pool.query(
        `UPDATE drones
         SET last_position = ST_SetSRID(ST_MakePoint($2, $3), 4326)::geography,
             position_source = $4,
             altitude_m = $5,
             heading_deg = $6,
             speed_mps = $7,
             battery_pct = $8,
             flight_state = $9,
             last_telemetry_at = $10,
             online = TRUE
         WHERE id = $1
         RETURNING ${DRONE_SELECT}`,
        [
          droneId,
          params.lng,
          params.lat,
          params.positionSource,
          params.altitudeM,
          params.headingDeg,
          params.speedMps,
          params.batteryPct,
          params.flightState,
          params.timestamp
        ]
      );
      return res.rows[0] ? mapDrone(res.rows[0]) : null;
    },

    async recordDroneEvent(droneId, event) {
      const res = await pool.query(
        `UPDATE drones SET last_event_json = $2::jsonb WHERE id = $1 RETURNING ${DRONE_SELECT}`,
        [droneId, JSON.stringify(event)]
      );
      return res.rows[0] ? mapDrone(res.rows[0]) : null;
    },

    async updateDroneVideo(droneId, video) {
      const res = await pool.query(
        `UPDATE drones SET video_stream_json = $2::jsonb WHERE id = $1 RETURNING ${DRONE_SELECT}`,
        [droneId, JSON.stringify(video)]
      );
      return res.rows[0] ? mapDrone(res.rows[0]) : null;
    },

    async setDroneOnline(droneId, online) {
      const res = await pool.query(
        `UPDATE drones SET online = $2 WHERE id = $1 RETURNING ${DRONE_SELECT}`,
        [droneId, online]
      );
      return res.rows[0] ? mapDrone(res.rows[0]) : null;
    },

    async findAirspaceZoneAtPoint(jurisdiction, lat, lng) {
      const res = await pool.query(
        `SELECT id, zone_type, authority
         FROM airspace_zones
         WHERE jurisdiction = $1
           AND ST_Intersects(geom, ST_SetSRID(ST_MakePoint($2, $3), 4326)::geography)
         ORDER BY CASE zone_type WHEN 'red' THEN 1 WHEN 'yellow' THEN 2 ELSE 3 END
         LIMIT 1`,
        [jurisdiction, lng, lat]
      );
      if (!res.rows[0]) return null;
      return {
        id: res.rows[0].id,
        zoneType: res.rows[0].zone_type,
        authority: res.rows[0].authority
      };
    },

    async createMission(params) {
      const res = await pool.query(
        `INSERT INTO drone_missions (
           jurisdiction, case_id, drone_id, status, command_type, target_location,
           altitude_m, speed_mps, pilot_in_command, created_by
         )
         VALUES ($1, $2, $3, 'draft', $4, ST_SetSRID(ST_MakePoint($5, $6), 4326)::geography, $7, $8, $9, $10)
         RETURNING id`,
        [
          params.jurisdiction,
          params.caseId,
          params.droneId,
          params.commandType,
          params.lng,
          params.lat,
          params.altitudeM,
          params.speedMps,
          params.pilotInCommand,
          params.createdBy
        ]
      );
      return (await this.getMissionById(res.rows[0].id))!;
    },

    async listMissions(jurisdiction) {
      const res = await pool.query(
        `SELECT ${MISSION_SELECT}
         FROM drone_missions m
         LEFT JOIN approvals a ON a.mission_id = m.id
         WHERE m.jurisdiction = $1
         GROUP BY m.id
         ORDER BY m.created_at DESC`,
        [jurisdiction]
      );
      return res.rows.map(mapMission);
    },

    async getMissionById(id) {
      const res = await pool.query(
        `SELECT ${MISSION_SELECT}
         FROM drone_missions m
         LEFT JOIN approvals a ON a.mission_id = m.id
         WHERE m.id = $1
         GROUP BY m.id`,
        [id]
      );
      return res.rows[0] ? mapMission(res.rows[0]) : null;
    },

    async recordMissionApproval(params) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const mRes = await client.query('SELECT id, status FROM drone_missions WHERE id = $1 FOR UPDATE', [
          params.missionId
        ]);
        if (!mRes.rows[0]) {
          const err: any = new Error('Mission not found');
          err.statusCode = 404;
          throw err;
        }
        if (mRes.rows[0].status !== 'draft') {
          const err: any = new Error(`Mission cannot be approved from status '${mRes.rows[0].status}'`);
          err.statusCode = 409;
          throw err;
        }

        const existingOp = await client.query(
          'SELECT 1 FROM approvals WHERE mission_id = $1 AND operator_id = $2',
          [params.missionId, params.operatorId]
        );
        if (existingOp.rows[0]) {
          const err: any = new Error('Second approval must come from a different operator');
          err.statusCode = 409;
          throw err;
        }

        await client.query(
          `INSERT INTO approvals (
             mission_id, operator_id, airspace_weather_hash, signature, public_key_id, issued_at, expires_at
           ) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [
            params.missionId,
            params.operatorId,
            params.airspaceWeatherHash,
            params.signature,
            params.publicKeyId,
            params.issuedAt,
            params.expiresAt
          ]
        );

        const countRes = await client.query<{ cnt: string }>(
          'SELECT COUNT(*) AS cnt FROM approvals WHERE mission_id = $1',
          [params.missionId]
        );
        const total = Number(countRes.rows[0].cnt);
        const approvedNow = total >= params.approvalsRequired;

        if (approvedNow) {
          await client.query(
            `UPDATE drone_missions
             SET status = 'active', last_command_id = $2, updated_at = NOW()
             WHERE id = $1`,
            [params.missionId, params.commandId]
          );
        }

        await client.query('COMMIT');
        const mission = (await this.getMissionById(params.missionId))!;
        return { mission, approvedNow };
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    },

    async recordMissionAck({ commandId, status, reason }) {
      const nextMissionStatus = status === 'completed' ? 'completed' : undefined;
      const res = await pool.query(
        `UPDATE drone_missions
         SET last_ack_status = $2,
             last_ack_reason = COALESCE($3, last_ack_reason),
             status = COALESCE($4, status),
             updated_at = NOW()
         WHERE last_command_id = $1
         RETURNING id`,
        [commandId, status, reason ?? null, nextMissionStatus ?? null]
      );
      if (!res.rows[0]) return null;
      return this.getMissionById(res.rows[0].id);
    },

    async abortMission(missionId, _actorUserId, reason) {
      const res = await pool.query(
        `UPDATE drone_missions
         SET status = 'aborted', last_ack_reason = $2, updated_at = NOW()
         WHERE id = $1 AND status IN ('draft', 'approved', 'active')
         RETURNING id`,
        [missionId, reason]
      );
      if (!res.rows[0]) return null;
      return this.getMissionById(res.rows[0].id);
    },

    async findActiveMissionByDroneId(droneId) {
      const res = await pool.query(
        `SELECT id FROM drone_missions
         WHERE drone_id = $1 AND status IN ('approved', 'active')
         ORDER BY updated_at DESC LIMIT 1`,
        [droneId]
      );
      if (!res.rows[0]) return null;
      return this.getMissionById(res.rows[0].id);
    },

    async systemTransitionCase(params) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const currentRes = await client.query(
          `SELECT ${CASE_SELECT} FROM cases c WHERE c.id = $1 FOR UPDATE`,
          [params.caseId]
        );
        if (!currentRes.rows[0]) {
          await client.query('ROLLBACK');
          return null;
        }
        const current = mapCase(currentRes.rows[0]);
        assertValidCaseTransition(current.status as CaseStatus, params.nextStatus, {
          kind: params.actorKind
        });
        await client.query('UPDATE cases SET status = $2 WHERE id = $1', [
          params.caseId,
          params.nextStatus
        ]);
        await appendHashedEvent(client, {
          caseId: params.caseId,
          actorUserId: null,
          action: params.action,
          payload: {
            from: current.status,
            to: params.nextStatus,
            ...(params.payload ?? {})
          }
        });
        const updated = await client.query(`SELECT ${CASE_SELECT} FROM cases c WHERE c.id = $1`, [
          params.caseId
        ]);
        await client.query('COMMIT');
        return mapCase(updated.rows[0]);
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    }
  };
}

export { haversineKm };
