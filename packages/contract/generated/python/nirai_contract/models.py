# AUTO-GENERATED from packages/contract/schemas/*.schema.json. Do not edit manually.
from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Literal, Optional

CONTRACT_SCHEMA_VERSION = "1.0"


def build_drone_topic(jurisdiction: str, drone_id: str, message: str) -> str:
    return f"nirai/v1/{jurisdiction}/drones/{drone_id}/{message}"


@dataclass(frozen=True)
class DroneCapabilitiesLimits:
    max_speed_mps: float
    max_altitude_m: float
    geofence_radius_m: Optional[float] = None

@dataclass(frozen=True)
class DroneCapabilitiesCamera:
    present: bool
    gimbal_present: bool
    stream_protocols: Optional[list[Literal["rtsp", "webrtc", "hls"]]] = None

@dataclass(frozen=True)
class DroneCapabilities:
    schema_version: Literal["1.0"]
    drone_id: str
    jurisdiction: str
    timestamp: str
    vehicle_type: Literal["multirotor", "vtol", "phone_carried", "sim"]
    adapter_name: str
    adapter_version: str
    supported_commands: list[Literal["goto", "orbit", "hold", "return", "land", "abort"]]
    limits: DroneCapabilitiesLimits
    camera: DroneCapabilitiesCamera

@dataclass(frozen=True)
class DroneTelemetryPosition:
    lat: float
    lng: float
    source: Literal["gps", "sim"]

@dataclass(frozen=True)
class DroneTelemetry:
    schema_version: Literal["1.0"]
    drone_id: str
    jurisdiction: str
    timestamp: str
    seq: int
    position: DroneTelemetryPosition
    height_agl_m: float
    heading_deg: float
    ground_speed_mps: float
    battery_pct: float
    gps_fix: Literal["none", "2d", "3d", "rtk"]
    gps_accuracy_m: float
    link_quality_pct: float
    flight_state: Literal["idle", "armed", "takeoff", "enroute", "orbiting", "holding", "returning", "landing", "landed", "fault"]

@dataclass(frozen=True)
class DroneEvent:
    schema_version: Literal["1.0"]
    event_id: str
    drone_id: str
    jurisdiction: str
    timestamp: str
    event_type: Literal["armed", "takeoff", "waypoint_reached", "arrived", "geofence_breach", "low_battery", "link_lost", "return_started", "landed", "fault"]
    severity: Literal["info", "warning", "critical"]
    mission_id: Optional[str] = None
    details: Optional[dict[str, Any]] = None

@dataclass(frozen=True)
class DroneCommandParameters:
    lat: Optional[float] = None
    lng: Optional[float] = None
    altitude_m: Optional[float] = None
    speed_mps: Optional[float] = None
    radius_m: Optional[float] = None

@dataclass(frozen=True)
class DroneCommandApproval:
    approval_id: str
    operator_id: str
    issued_at: str
    expires_at: str
    airspace_weather_hash: str
    signature: str
    public_key_id: str

@dataclass(frozen=True)
class DroneCommand:
    schema_version: Literal["1.0"]
    command_id: str
    mission_id: str
    drone_id: str
    jurisdiction: str
    timestamp: str
    command_type: Literal["goto", "orbit", "hold", "return", "land", "abort"]
    parameters: DroneCommandParameters
    approval: DroneCommandApproval

@dataclass(frozen=True)
class DroneAck:
    schema_version: Literal["1.0"]
    command_id: str
    mission_id: str
    drone_id: str
    jurisdiction: str
    timestamp: str
    status: Literal["accepted", "rejected", "completed"]
    reason: Optional[str] = None

@dataclass(frozen=True)
class DroneVideoResolution:
    width: int
    height: int

@dataclass(frozen=True)
class DroneVideo:
    schema_version: Literal["1.0"]
    drone_id: str
    jurisdiction: str
    timestamp: str
    protocol: Literal["rtsp", "webrtc", "hls"]
    relay_path: str
    codec: Literal["h264", "h265", "vp8"]
    resolution: DroneVideoResolution
    audio_included: bool
    fps: Optional[float] = None

@dataclass(frozen=True)
class DroneStatus:
    schema_version: Literal["1.0"]
    drone_id: str
    jurisdiction: str
    timestamp: str
    online: bool
    reason: Literal["online", "clean_disconnect", "unexpected_disconnect"]
