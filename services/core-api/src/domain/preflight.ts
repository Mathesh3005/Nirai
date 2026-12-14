import { sha256Hex } from '../security/crypto.js';
import type { CaseRecord, DroneRecord } from '../repos/types.js';

export type AirspaceZoneType = 'green' | 'yellow' | 'red';

export interface AirspaceZone {
  id: string;
  jurisdiction: string;
  zoneType: AirspaceZoneType;
  authority: string;
  polygon: Array<[number, number]>; // [lat, lng]
}

export interface WeatherSnapshot {
  windMps: number;
  rainMmHr: number;
  source: string;
}

export interface WeatherProvider {
  getWeather(lat: number, lng: number): Promise<WeatherSnapshot>;
}

export const defaultWeatherProvider: WeatherProvider = {
  async getWeather() {
    return { windMps: 4.5, rainMmHr: 0.0, source: 'nominal-local' };
  }
};

export const REFERENCE_AIRSPACE_ZONES: AirspaceZone[] = [
  {
    id: 'VOMM-RED-01',
    jurisdiction: 'tn-chennai',
    zoneType: 'red',
    authority: 'AAI Chennai Airport (Reference Demo Zone)',
    polygon: [
      [12.965, 80.135],
      [12.965, 80.205],
      [13.025, 80.205],
      [13.025, 80.135],
      [12.965, 80.135]
    ]
  },
  {
    id: 'TN-YELLOW-SECRETARIAT',
    jurisdiction: 'tn-chennai',
    zoneType: 'yellow',
    authority: 'Chennai Secretariat / Fort St. George (Reference Demo Zone)',
    polygon: [
      [13.074, 80.278],
      [13.074, 80.292],
      [13.086, 80.292],
      [13.086, 80.278],
      [13.074, 80.278]
    ]
  }
];

export function pointInPolygon(lat: number, lng: number, polygon: Array<[number, number]>): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [yi, xi] = polygon[i];
    const [yj, xj] = polygon[j];
    const intersect =
      yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export interface PreflightReport {
  pass: boolean;
  reasons: string[];
  airspace: {
    zoneId: string;
    zoneType: AirspaceZoneType;
    authority: string;
  };
  weather: WeatherSnapshot & { withinLimits: boolean };
  droneChecks: {
    online: boolean;
    batteryPct: number;
    batteryOk: boolean;
    withinAltitudeLimit: boolean;
    withinSpeedLimit: boolean;
  };
  caseReady: boolean;
  pilotNamed: boolean;
  approvalsRequired: number;
  airspaceWeatherHash: string;
}

export const MIN_LAUNCH_BATTERY_PCT = 25;
export const MAX_WIND_MPS = 12;
export const MAX_RAIN_MM_HR = 2;

export function evaluatePreflight(params: {
  lat: number;
  lng: number;
  altitudeM: number;
  speedMps: number;
  pilotInCommand: string;
  drone: DroneRecord | null;
  linkedCase: CaseRecord | null;
  zoneHit: { id: string; zoneType: AirspaceZoneType; authority: string } | null;
  weather: WeatherSnapshot;
}): PreflightReport {
  const reasons: string[] = [];

  const airspace = params.zoneHit
    ? {
        zoneId: params.zoneHit.id,
        zoneType: params.zoneHit.zoneType,
        authority: params.zoneHit.authority
      }
    : {
        zoneId: 'GREEN-OPEN',
        zoneType: 'green' as AirspaceZoneType,
        authority: 'Unrestricted VLOS Corridor (Reference)'
      };

  if (airspace.zoneType === 'red') {
    reasons.push(`Target is inside RED no-fly zone (${airspace.zoneId})`);
  }

  const weatherOk = params.weather.windMps <= MAX_WIND_MPS && params.weather.rainMmHr <= MAX_RAIN_MM_HR;
  if (!weatherOk) {
    reasons.push(
      `Weather exceeds operating limits (wind=${params.weather.windMps}m/s, rain=${params.weather.rainMmHr}mm/hr)`
    );
  }

  const droneOnline = Boolean(params.drone?.online);
  const batteryPct = params.drone?.batteryPct ?? 0;
  const batteryOk = batteryPct >= MIN_LAUNCH_BATTERY_PCT;
  if (!params.drone) {
    reasons.push('Drone not enrolled');
  } else {
    if (!droneOnline) reasons.push('Drone is offline');
    if (!batteryOk) reasons.push(`Battery ${batteryPct}% below ${MIN_LAUNCH_BATTERY_PCT}% minimum`);
  }

  const limits = (params.drone?.capabilities as { limits?: { max_altitude_m?: number; max_speed_mps?: number } } | null)
    ?.limits;
  const maxAlt = limits?.max_altitude_m ?? 120;
  const maxSpeed = limits?.max_speed_mps ?? 20;
  const withinAltitudeLimit = params.altitudeM >= 0 && params.altitudeM <= maxAlt;
  const withinSpeedLimit = params.speedMps > 0 && params.speedMps <= maxSpeed;
  if (!withinAltitudeLimit) reasons.push(`Requested altitude ${params.altitudeM}m exceeds limit ${maxAlt}m`);
  if (!withinSpeedLimit) reasons.push(`Requested speed ${params.speedMps}m/s exceeds limit ${maxSpeed}m/s`);

  const caseReady =
    !params.linkedCase ||
    params.linkedCase.status === 'unit_assigned' ||
    params.linkedCase.status === 'drone_requested';
  if (!caseReady && params.linkedCase) {
    reasons.push(`Case status '${params.linkedCase.status}' is not ready for drone dispatch`);
  }

  const pilotNamed = params.pilotInCommand.trim().length >= 2 && params.pilotInCommand !== 'Unassigned';
  if (!pilotNamed) {
    reasons.push('Pilot-in-command must be named');
  }

  const approvalsRequired = airspace.zoneType === 'yellow' ? 2 : 1;
  const airspaceWeatherHash = sha256Hex(
    JSON.stringify({
      zoneId: airspace.zoneId,
      zoneType: airspace.zoneType,
      windMps: params.weather.windMps,
      rainMmHr: params.weather.rainMmHr,
      lat: Number(params.lat.toFixed(6)),
      lng: Number(params.lng.toFixed(6))
    })
  );

  return {
    pass: reasons.length === 0,
    reasons,
    airspace,
    weather: { ...params.weather, withinLimits: weatherOk },
    droneChecks: {
      online: droneOnline,
      batteryPct,
      batteryOk,
      withinAltitudeLimit,
      withinSpeedLimit
    },
    caseReady,
    pilotNamed,
    approvalsRequired,
    airspaceWeatherHash
  };
}
