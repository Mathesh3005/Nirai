import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { Ajv, type ValidateFunction } from 'ajv';
import type { CoreRepository } from '../repos/types.js';

const require = createRequire(import.meta.url);
const addFormats = require('ajv-formats') as (ajv: Ajv) => void;

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CONTRACT_SCHEMAS_DIR =
  process.env.CONTRACT_SCHEMAS_DIR ||
  path.resolve(__dirname, '../../../../packages/contract/schemas');

const INBOUND_CHANNELS = ['capabilities', 'telemetry', 'events', 'ack', 'video', 'status'] as const;
type InboundChannel = (typeof INBOUND_CHANNELS)[number];

export interface IngestResult {
  accepted: boolean;
  channel?: InboundChannel;
  droneId?: string;
  reason?: string;
}

export function createDroneIngestor(
  repo: CoreRepository,
  broadcast: (type: string, payload: unknown) => void = () => {},
  schemasDir: string = CONTRACT_SCHEMAS_DIR
) {
  const ajv = new Ajv({ allErrors: true, strict: false });
  addFormats(ajv);

  const validators = new Map<InboundChannel, ValidateFunction>();
  for (const ch of INBOUND_CHANNELS) {
    const raw = fs.readFileSync(path.join(schemasDir, `${ch}.schema.json`), 'utf8');
    validators.set(ch, ajv.compile(JSON.parse(raw)));
  }

  async function ingest(topic: string, rawPayload: unknown): Promise<IngestResult> {
    const match = /^nirai\/v1\/([a-z0-9-]+)\/drones\/([a-zA-Z0-9_-]+)\/([a-z]+)$/.exec(topic);
    if (!match) {
      return { accepted: false, reason: 'Unrecognized drone topic format' };
    }

    const [, topicJurisdiction, topicDroneId, rawChannel] = match;
    if (!INBOUND_CHANNELS.includes(rawChannel as InboundChannel)) {
      return { accepted: false, reason: `Channel '${rawChannel}' is not an inbound drone channel` };
    }
    const channel = rawChannel as InboundChannel;
    const validate = validators.get(channel)!;

    let rawCandidate: unknown = rawPayload;
    if (typeof rawPayload === 'string' || Buffer.isBuffer(rawPayload)) {
      try {
        rawCandidate = JSON.parse(rawPayload.toString('utf8'));
      } catch {
        return { accepted: false, channel, droneId: topicDroneId, reason: 'Invalid JSON payload' };
      }
    }

    if (!validate(rawCandidate)) {
      return {
        accepted: false,
        channel,
        droneId: topicDroneId,
        reason: `Schema validation failed: ${ajv.errorsText(validate.errors)}`
      };
    }
    const payload = rawCandidate as Record<string, any>;

    if (payload.drone_id !== topicDroneId || payload.jurisdiction !== topicJurisdiction) {
      return {
        accepted: false,
        channel,
        droneId: topicDroneId,
        reason: 'Payload drone_id/jurisdiction mismatch with MQTT topic'
      };
    }

    const existing = await repo.getDroneById(topicDroneId);
    if (!existing) {
      return {
        accepted: false,
        channel,
        droneId: topicDroneId,
        reason: 'Drone is not enrolled'
      };
    }

    if (channel === 'capabilities') {
      const updated = await repo.updateDroneCapabilities(topicDroneId, {
        adapterName: payload.adapter_name,
        adapterVersion: payload.adapter_version,
        vehicleType: payload.vehicle_type,
        capabilities: payload
      });
      if (updated) broadcast('DRONES_UPDATED', [updated]);
    } else if (channel === 'telemetry') {
      const updated = await repo.updateDroneTelemetry(topicDroneId, {
        lat: payload.position.lat,
        lng: payload.position.lng,
        positionSource: payload.position.source,
        altitudeM: payload.height_agl_m,
        headingDeg: payload.heading_deg,
        speedMps: payload.ground_speed_mps,
        batteryPct: payload.battery_pct,
        flightState: payload.flight_state,
        timestamp: payload.timestamp
      });
      if (updated) broadcast('DRONE_TELEMETRY_UPDATED', updated);
    } else if (channel === 'events') {
      const updated = await repo.recordDroneEvent(topicDroneId, payload);
      broadcast('DRONE_EVENT', payload);
      if (updated) broadcast('DRONES_UPDATED', [updated]);

      if (payload.event_type === 'arrived') {
        const activeMission = await repo.findActiveMissionByDroneId(topicDroneId);
        if (activeMission?.caseId) {
          const linkedCase = await repo.getCaseById(activeMission.caseId);
          if (linkedCase && linkedCase.status === 'airborne') {
            const onScene = await repo.systemTransitionCase({
              caseId: linkedCase.id,
              actorKind: 'drone_telemetry',
              nextStatus: 'on_scene',
              action: 'DRONE_ARRIVED_ON_SCENE',
              payload: { droneId: topicDroneId, missionId: activeMission.id }
            });
            if (onScene) broadcast('CASE_UPDATED', onScene);
          }
        }
      } else if (
        ['geofence_breach', 'low_battery', 'link_lost', 'return_started', 'fault'].includes(
          payload.event_type
        )
      ) {
        broadcast('DRONE_FAILSAFE_ALERT', {
          droneId: topicDroneId,
          eventType: payload.event_type,
          severity: payload.severity,
          timestamp: payload.timestamp
        });
      }
    } else if (channel === 'video') {
      const updated = await repo.updateDroneVideo(topicDroneId, payload);
      if (updated) broadcast('DRONES_UPDATED', [updated]);
    } else if (channel === 'status') {
      const updated = await repo.setDroneOnline(topicDroneId, Boolean(payload.online));
      if (updated) broadcast('DRONES_UPDATED', [updated]);
    } else if (channel === 'ack') {
      const mission = await repo.recordMissionAck({
        commandId: payload.command_id,
        status: payload.status,
        reason: payload.reason
      });
      if (mission) broadcast('MISSION_UPDATED', mission);
      broadcast('DRONE_ACK', payload);
    }

    return { accepted: true, channel, droneId: topicDroneId };
  }

  return { ingest };
}
