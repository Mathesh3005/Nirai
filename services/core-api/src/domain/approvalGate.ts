import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { Ajv } from 'ajv';
import type { UserRole } from '../middleware/auth.js';
import type { CoreRepository, MissionRecord } from '../repos/types.js';
import { signApproval, type ApprovalKeyPair } from '../security/approvalKeys.js';
import {
  defaultWeatherProvider,
  evaluatePreflight,
  type PreflightReport,
  type WeatherProvider
} from './preflight.js';

const require = createRequire(import.meta.url);
const addFormats = require('ajv-formats') as (ajv: Ajv) => void;

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CONTRACT_SCHEMAS_DIR =
  process.env.CONTRACT_SCHEMAS_DIR ||
  path.resolve(__dirname, '../../../../packages/contract/schemas');

export type CommandPublisher = (topic: string, payload: Record<string, unknown>) => Promise<void> | void;

export class GateError extends Error {
  constructor(
    readonly statusCode: number,
    message: string,
    readonly details?: unknown
  ) {
    super(message);
  }
}

export function createApprovalGate(params: {
  repo: CoreRepository;
  approvalKeys: ApprovalKeyPair;
  publishCmd: CommandPublisher;
  broadcast?: (type: string, payload: unknown) => void;
  weatherProvider?: WeatherProvider;
  schemasDir?: string;
}) {
  const {
    repo,
    approvalKeys,
    publishCmd,
    broadcast = () => {},
    weatherProvider = defaultWeatherProvider,
    schemasDir = CONTRACT_SCHEMAS_DIR
  } = params;

  const ajv = new Ajv({ allErrors: true, strict: false });
  addFormats(ajv);
  const cmdSchema = JSON.parse(fs.readFileSync(path.join(schemasDir, 'cmd.schema.json'), 'utf8'));
  const validateCmd = ajv.compile(cmdSchema);

  async function preflightForMission(mission: MissionRecord): Promise<PreflightReport> {
    const [drone, linkedCase, zoneHit, weather] = await Promise.all([
      repo.getDroneById(mission.droneId),
      mission.caseId ? repo.getCaseById(mission.caseId) : Promise.resolve(null),
      repo.findAirspaceZoneAtPoint(
        mission.jurisdiction,
        mission.targetLocation.lat,
        mission.targetLocation.lng
      ),
      weatherProvider.getWeather(mission.targetLocation.lat, mission.targetLocation.lng)
    ]);

    return evaluatePreflight({
      lat: mission.targetLocation.lat,
      lng: mission.targetLocation.lng,
      altitudeM: mission.altitudeM,
      speedMps: mission.speedMps,
      pilotInCommand: mission.pilotInCommand,
      drone,
      linkedCase,
      zoneHit,
      weather
    });
  }

  async function approveMission(input: {
    missionId: string;
    operatorId: string;
    operatorRole: UserRole;
  }) {
    if (!['operator', 'supervisor', 'admin'].includes(input.operatorRole)) {
      throw new GateError(403, 'Only authenticated operators or supervisors may approve a launch');
    }

    const mission = await repo.getMissionById(input.missionId);
    if (!mission) {
      throw new GateError(404, 'Mission not found');
    }
    if (mission.status !== 'draft') {
      throw new GateError(409, `Mission cannot be approved from status '${mission.status}'`);
    }

    const preflight = await preflightForMission(mission);
    if (!preflight.pass) {
      const status = preflight.airspace.zoneType === 'red' ? 403 : 409;
      throw new GateError(status, preflight.reasons.join('; '), preflight);
    }

    const commandId = crypto.randomUUID();
    const approvalId = crypto.randomUUID();
    const now = new Date();
    const issuedAt = now.toISOString();
    const expiresAt = new Date(now.getTime() + 60_000).toISOString();

    const signature = signApproval(
      {
        approvalId,
        missionId: mission.id,
        droneId: mission.droneId,
        commandId,
        commandType: mission.commandType,
        operatorId: input.operatorId,
        issuedAt,
        expiresAt,
        airspaceWeatherHash: preflight.airspaceWeatherHash
      },
      approvalKeys.privateKeyPem
    );

    const { mission: updatedMission, approvedNow } = await repo.recordMissionApproval({
      missionId: mission.id,
      operatorId: input.operatorId,
      airspaceWeatherHash: preflight.airspaceWeatherHash,
      signature,
      publicKeyId: approvalKeys.publicKeyId,
      issuedAt,
      expiresAt,
      approvalsRequired: preflight.approvalsRequired,
      commandId
    });

    if (!approvedNow) {
      broadcast('MISSION_PENDING_SECOND_APPROVAL', updatedMission);
      return {
        approvedNow: false,
        mission: updatedMission,
        preflight,
        command: null
      };
    }

    const cmdPayload: Record<string, unknown> = {
      schema_version: '1.0',
      command_id: commandId,
      mission_id: updatedMission.id,
      drone_id: updatedMission.droneId,
      jurisdiction: updatedMission.jurisdiction,
      timestamp: issuedAt,
      command_type: updatedMission.commandType,
      parameters: {
        lat: updatedMission.targetLocation.lat,
        lng: updatedMission.targetLocation.lng,
        altitude_m: updatedMission.altitudeM,
        speed_mps: updatedMission.speedMps
      },
      approval: {
        approval_id: approvalId,
        operator_id: input.operatorId,
        issued_at: issuedAt,
        expires_at: expiresAt,
        airspace_weather_hash: preflight.airspaceWeatherHash,
        signature,
        public_key_id: approvalKeys.publicKeyId
      }
    };

    if (!validateCmd(cmdPayload)) {
      throw new GateError(500, `Outbound cmd failed contract validation: ${ajv.errorsText(validateCmd.errors)}`);
    }

    if (updatedMission.caseId) {
      const linked = await repo.getCaseById(updatedMission.caseId);
      if (linked && linked.status === 'unit_assigned') {
        await repo.systemTransitionCase({
          caseId: linked.id,
          actorKind: 'approval_gate',
          nextStatus: 'drone_requested',
          action: 'DRONE_SUPPORT_REQUESTED',
          payload: { missionId: updatedMission.id }
        });
      }
      const updatedCase = await repo.systemTransitionCase({
        caseId: updatedMission.caseId,
        actorKind: 'approval_gate',
        nextStatus: 'airborne',
        action: 'DRONE_LAUNCH_APPROVED',
        payload: { missionId: updatedMission.id, droneId: updatedMission.droneId, commandId }
      });
      if (updatedCase) broadcast('CASE_UPDATED', updatedCase);
    }

    const topic = `nirai/v1/${updatedMission.jurisdiction}/drones/${updatedMission.droneId}/cmd`;
    await publishCmd(topic, cmdPayload);
    broadcast('MISSION_ACTIVE', updatedMission);

    return {
      approvedNow: true,
      mission: updatedMission,
      preflight,
      command: cmdPayload
    };
  }

  async function issueRecallCommand(input: {
    droneId: string;
    jurisdiction: string;
    operatorId: string;
    commandType: 'return' | 'abort';
    missionId?: string;
    reason: string;
  }) {
    const drone = await repo.getDroneById(input.droneId);
    if (!drone) {
      throw new GateError(404, 'Drone not found');
    }

    const activeMission = input.missionId
      ? await repo.getMissionById(input.missionId)
      : await repo.findActiveMissionByDroneId(input.droneId);

    const missionId = activeMission?.id ?? crypto.randomUUID();
    const commandId = crypto.randomUUID();
    const approvalId = crypto.randomUUID();
    const now = new Date();
    const issuedAt = now.toISOString();
    const expiresAt = new Date(now.getTime() + 60_000).toISOString();
    const hash = '0'.repeat(64);

    const signature = signApproval(
      {
        approvalId,
        missionId,
        droneId: drone.id,
        commandId,
        commandType: input.commandType,
        operatorId: input.operatorId,
        issuedAt,
        expiresAt,
        airspaceWeatherHash: hash
      },
      approvalKeys.privateKeyPem
    );

    const cmdPayload: Record<string, unknown> = {
      schema_version: '1.0',
      command_id: commandId,
      mission_id: missionId,
      drone_id: drone.id,
      jurisdiction: drone.jurisdiction,
      timestamp: issuedAt,
      command_type: input.commandType,
      parameters: {},
      approval: {
        approval_id: approvalId,
        operator_id: input.operatorId,
        issued_at: issuedAt,
        expires_at: expiresAt,
        airspace_weather_hash: hash,
        signature,
        public_key_id: approvalKeys.publicKeyId
      }
    };

    if (!validateCmd(cmdPayload)) {
      throw new GateError(500, `Outbound recall cmd invalid: ${ajv.errorsText(validateCmd.errors)}`);
    }

    if (activeMission) {
      const aborted = await repo.abortMission(activeMission.id, input.operatorId, input.reason);
      if (aborted) broadcast('MISSION_ABORTED', aborted);
    }

    const topic = `nirai/v1/${drone.jurisdiction}/drones/${drone.id}/cmd`;
    await publishCmd(topic, cmdPayload);
    return { command: cmdPayload, abortedMissionId: activeMission?.id ?? null };
  }

  return { preflightForMission, approveMission, issueRecallCommand };
}
