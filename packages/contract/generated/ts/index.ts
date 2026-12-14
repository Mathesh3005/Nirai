// AUTO-GENERATED from packages/contract/schemas/*.schema.json. Do not edit manually.

export const CONTRACT_SCHEMA_VERSION = '1.0' as const;

export const DRONE_MESSAGE_CHANNELS = [
  'capabilities',
  'telemetry',
  'events',
  'cmd',
  'ack',
  'video',
  'status'
] as const;

export type DroneMessageChannel = (typeof DRONE_MESSAGE_CHANNELS)[number];

export function buildDroneTopic(
  jurisdiction: string,
  droneId: string,
  channel: DroneMessageChannel
): string {
  return `nirai/v1/${jurisdiction}/drones/${droneId}/${channel}`;
}

export interface DroneCapabilitiesLimits {
  max_speed_mps: number;
  max_altitude_m: number;
  geofence_radius_m?: number;
}

export interface DroneCapabilitiesCamera {
  present: boolean;
  gimbal_present: boolean;
  stream_protocols?: Array<"rtsp" | "webrtc" | "hls">;
}

export interface DroneCapabilities {
  schema_version: "1.0";
  drone_id: string;
  jurisdiction: string;
  timestamp: string;
  vehicle_type: "multirotor" | "vtol" | "phone_carried" | "sim";
  adapter_name: string;
  adapter_version: string;
  supported_commands: Array<"goto" | "orbit" | "hold" | "return" | "land" | "abort">;
  limits: DroneCapabilitiesLimits;
  camera: DroneCapabilitiesCamera;
}

export interface DroneTelemetryPosition {
  lat: number;
  lng: number;
  source: "gps" | "sim";
}

export interface DroneTelemetry {
  schema_version: "1.0";
  drone_id: string;
  jurisdiction: string;
  timestamp: string;
  seq: number;
  position: DroneTelemetryPosition;
  height_agl_m: number;
  heading_deg: number;
  ground_speed_mps: number;
  battery_pct: number;
  gps_fix: "none" | "2d" | "3d" | "rtk";
  gps_accuracy_m: number;
  link_quality_pct: number;
  flight_state: "idle" | "armed" | "takeoff" | "enroute" | "orbiting" | "holding" | "returning" | "landing" | "landed" | "fault";
}

export interface DroneEvent {
  schema_version: "1.0";
  event_id: string;
  drone_id: string;
  jurisdiction: string;
  timestamp: string;
  event_type: "armed" | "takeoff" | "waypoint_reached" | "arrived" | "geofence_breach" | "low_battery" | "link_lost" | "return_started" | "landed" | "fault";
  severity: "info" | "warning" | "critical";
  mission_id?: string;
  details?: Record<string, unknown>;
}

export interface DroneCommandParameters {
  lat?: number;
  lng?: number;
  altitude_m?: number;
  speed_mps?: number;
  radius_m?: number;
}

export interface DroneCommandApproval {
  approval_id: string;
  operator_id: string;
  issued_at: string;
  expires_at: string;
  airspace_weather_hash: string;
  signature: string;
  public_key_id: string;
}

export interface DroneCommand {
  schema_version: "1.0";
  command_id: string;
  mission_id: string;
  drone_id: string;
  jurisdiction: string;
  timestamp: string;
  command_type: "goto" | "orbit" | "hold" | "return" | "land" | "abort";
  parameters: DroneCommandParameters;
  approval: DroneCommandApproval;
}

export interface DroneAck {
  schema_version: "1.0";
  command_id: string;
  mission_id: string;
  drone_id: string;
  jurisdiction: string;
  timestamp: string;
  status: "accepted" | "rejected" | "completed";
  reason?: string;
}

export interface DroneVideoResolution {
  width: number;
  height: number;
}

export interface DroneVideo {
  schema_version: "1.0";
  drone_id: string;
  jurisdiction: string;
  timestamp: string;
  protocol: "rtsp" | "webrtc" | "hls";
  relay_path: string;
  codec: "h264" | "h265" | "vp8";
  resolution: DroneVideoResolution;
  fps?: number;
  audio_included: boolean;
}

export interface DroneStatus {
  schema_version: "1.0";
  drone_id: string;
  jurisdiction: string;
  timestamp: string;
  online: boolean;
  reason: "online" | "clean_disconnect" | "unexpected_disconnect";
}

export type AnyDroneMessage = DroneCapabilities | DroneTelemetry | DroneEvent | DroneCommand | DroneAck | DroneVideo | DroneStatus;
