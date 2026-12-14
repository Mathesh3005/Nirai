from __future__ import annotations

import json
import math
import threading
import time
import uuid
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any

from .approval import verify_command_approval
from .transport import InMemoryMqttTransport, MqttTransport


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def _haversine_m(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    r = 6_371_000.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.atan2(math.sqrt(a), math.sqrt(1 - a))


@dataclass
class AdapterConfig:
    drone_id: str
    jurisdiction: str
    core_public_key_pem: str
    home_lat: float = 13.0827
    home_lng: float = 80.2707
    telemetry_hz: float = 2.0
    step_speed_mps: float = 250.0  # Accelerated simulation speed for fast conformance runs
    link_loss_timeout_sec: float = 0.6


class SimDroneAdapter:
    """
    Reference virtual drone adapter implementing the standard 5-method contract:
    connect(config), capabilities(), start(), handle(command), stop().
    """

    def __init__(self, transport: MqttTransport) -> None:
        self._transport = transport
        self._config: AdapterConfig | None = None
        self._lock = threading.RLock()
        self._running = False
        self._stop_event = threading.Event()
        self._thread: threading.Thread | None = None

        self._lat = 13.0827
        self._lng = 80.2707
        self._alt_m = 0.0
        self._heading_deg = 0.0
        self._speed_mps = 0.0
        self._battery_pct = 98.0
        self._flight_state = "idle"
        self._seq = 0
        self._target: tuple[float, float, float] | None = None
        self._active_mission_id: str | None = None
        self._processed_command_ids: set[str] = set()
        self._link_lost = False
        self._last_link_ok = time.monotonic()

        if isinstance(self._transport, InMemoryMqttTransport):
            self._transport.set_reconnect_callback(self._on_transport_reconnect)

    def _topic(self, message: str) -> str:
        assert self._config is not None
        return f"nirai/v1/{self._config.jurisdiction}/drones/{self._config.drone_id}/{message}"

    def connect(self, config: AdapterConfig) -> None:
        self._config = config
        self._lat = config.home_lat
        self._lng = config.home_lng
        self._last_link_ok = time.monotonic()

        lwt_payload = json.dumps(
            {
                "schema_version": "1.0",
                "drone_id": config.drone_id,
                "jurisdiction": config.jurisdiction,
                "timestamp": _utc_now_iso(),
                "online": False,
                "reason": "unexpected_disconnect",
            }
        )
        self._transport.set_last_will(self._topic("status"), lwt_payload, qos=1, retain=True)
        self._transport.connect()
        self._transport.subscribe(self._topic("cmd"), self._on_cmd_message, qos=1)

        self._publish_online()
        self._publish_capabilities()

    def capabilities(self) -> dict[str, Any]:
        assert self._config is not None
        return {
            "schema_version": "1.0",
            "drone_id": self._config.drone_id,
            "jurisdiction": self._config.jurisdiction,
            "timestamp": _utc_now_iso(),
            "vehicle_type": "sim",
            "adapter_name": "nirai-sim-python",
            "adapter_version": "1.0.0",
            "supported_commands": ["goto", "orbit", "hold", "return", "land", "abort"],
            "limits": {
                "max_speed_mps": 20.0,
                "max_altitude_m": 120.0,
                "geofence_radius_m": 2000.0,
            },
            "camera": {
                "present": True,
                "gimbal_present": False,
                "stream_protocols": ["rtsp", "webrtc"],
            },
        }

    def start(self) -> None:
        assert self._config is not None
        if self._running:
            return
        self._running = True
        self._stop_event.clear()
        self._thread = threading.Thread(target=self._loop, daemon=True)
        self._thread.start()

    def stop(self) -> None:
        self._running = False
        self._stop_event.set()
        if self._thread and self._thread.is_alive():
            self._thread.join(timeout=2.0)
        if self._config is not None and self._transport.connected:
            offline = {
                "schema_version": "1.0",
                "drone_id": self._config.drone_id,
                "jurisdiction": self._config.jurisdiction,
                "timestamp": _utc_now_iso(),
                "online": False,
                "reason": "clean_disconnect",
            }
            self._transport.publish(self._topic("status"), json.dumps(offline), qos=1, retain=True)
            self._transport.disconnect()

    def simulate_link_cut(self) -> None:
        """Simulates loss of C2 link so the failsafe triggers return-to-home."""
        with self._lock:
            self._link_lost = True
            self._trigger_link_loss_return()

    def restore_link(self) -> None:
        with self._lock:
            self._link_lost = False
            self._last_link_ok = time.monotonic()

    def handle(self, command: dict[str, Any]) -> dict[str, Any]:
        assert self._config is not None
        cmd_id = str(command.get("command_id", ""))
        mission_id = str(command.get("mission_id", ""))

        with self._lock:
            # Idempotent deduplication across broker restarts / redeliveries
            if cmd_id and cmd_id in self._processed_command_ids:
                ack = self._build_ack(cmd_id, mission_id, "accepted", "Duplicate command ignored (idempotent)")
                return ack

            ok, reason = verify_command_approval(
                command,
                expected_drone_id=self._config.drone_id,
                core_public_key_pem=self._config.core_public_key_pem,
            )
            if not ok:
                ack = self._build_ack(cmd_id, mission_id, "rejected", reason)
                self._publish_ack(ack)
                return ack

            self._processed_command_ids.add(cmd_id)
            self._active_mission_id = mission_id
            self._last_link_ok = time.monotonic()
            cmd_type = command["command_type"]
            params = command.get("parameters", {})

            if cmd_type == "goto":
                lat = float(params.get("lat", self._lat))
                lng = float(params.get("lng", self._lng))
                alt = float(params.get("altitude_m", 35.0))
                self._target = (lat, lng, alt)
                if self._flight_state in ("idle", "landed"):
                    self._flight_state = "armed"
                    self._publish_event("armed", "info", mission_id)
                    self._flight_state = "takeoff"
                    self._alt_m = alt
                    self._publish_event("takeoff", "info", mission_id)
                self._flight_state = "enroute"
                self._speed_mps = float(params.get("speed_mps", 12.0))
            elif cmd_type == "return":
                self._target = (self._config.home_lat, self._config.home_lng, 30.0)
                self._flight_state = "returning"
                self._publish_event("return_started", "warning", mission_id)
            elif cmd_type == "hold":
                self._target = None
                self._speed_mps = 0.0
                self._flight_state = "holding"
            elif cmd_type == "land":
                self._target = None
                self._alt_m = 0.0
                self._speed_mps = 0.0
                self._flight_state = "landed"
                self._publish_event("landed", "info", mission_id)
            elif cmd_type == "abort":
                self._target = (self._config.home_lat, self._config.home_lng, 30.0)
                self._flight_state = "returning"
                self._publish_event("return_started", "critical", mission_id)

            ack = self._build_ack(cmd_id, mission_id, "accepted", f"Command {cmd_type} accepted")
            self._publish_ack(ack)
            return ack

    def _on_cmd_message(self, _topic: str, raw: str) -> None:
        try:
            cmd = json.loads(raw)
        except json.JSONDecodeError:
            return
        self.handle(cmd)

    def _on_transport_reconnect(self) -> None:
        if not self._running:
            return
        try:
            self._transport.connect()
            self._publish_online()
            self._publish_capabilities()
            self.restore_link()
        except ConnectionError:
            pass

    def _publish_online(self) -> None:
        assert self._config is not None
        if not self._transport.connected:
            return
        payload = {
            "schema_version": "1.0",
            "drone_id": self._config.drone_id,
            "jurisdiction": self._config.jurisdiction,
            "timestamp": _utc_now_iso(),
            "online": True,
            "reason": "online",
        }
        self._transport.publish(self._topic("status"), json.dumps(payload), qos=1, retain=True)

    def _publish_capabilities(self) -> None:
        if not self._transport.connected:
            return
        self._transport.publish(
            self._topic("capabilities"),
            json.dumps(self.capabilities()),
            qos=1,
            retain=True,
        )

    def _build_ack(self, cmd_id: str, mission_id: str, status: str, reason: str) -> dict[str, Any]:
        assert self._config is not None
        return {
            "schema_version": "1.0",
            "command_id": cmd_id or str(uuid.uuid4()),
            "mission_id": mission_id or str(uuid.uuid4()),
            "drone_id": self._config.drone_id,
            "jurisdiction": self._config.jurisdiction,
            "timestamp": _utc_now_iso(),
            "status": status,
            "reason": reason,
        }

    def _publish_ack(self, ack: dict[str, Any]) -> None:
        if self._transport.connected:
            self._transport.publish(self._topic("ack"), json.dumps(ack), qos=1, retain=False)

    def _publish_event(self, event_type: str, severity: str, mission_id: str | None = None) -> None:
        assert self._config is not None
        if not self._transport.connected:
            return
        ev: dict[str, Any] = {
            "schema_version": "1.0",
            "event_id": str(uuid.uuid4()),
            "drone_id": self._config.drone_id,
            "jurisdiction": self._config.jurisdiction,
            "timestamp": _utc_now_iso(),
            "event_type": event_type,
            "severity": severity,
        }
        if mission_id:
            ev["mission_id"] = mission_id
        self._transport.publish(self._topic("events"), json.dumps(ev), qos=1, retain=False)

    def _trigger_link_loss_return(self) -> None:
        assert self._config is not None
        if self._flight_state in ("idle", "landed", "returning"):
            return
        self._publish_event("link_lost", "warning", self._active_mission_id)
        self._target = (self._config.home_lat, self._config.home_lng, 30.0)
        self._flight_state = "returning"
        self._publish_event("return_started", "warning", self._active_mission_id)

    def _step_physics(self, dt: float) -> None:
        assert self._config is not None
        if self._link_lost:
            self._trigger_link_loss_return()

        if self._target is None:
            return

        t_lat, t_lng, t_alt = self._target
        dist = _haversine_m(self._lat, self._lng, t_lat, t_lng)
        step_dist = self._config.step_speed_mps * dt

        if dist <= max(5.0, step_dist):
            self._lat = t_lat
            self._lng = t_lng
            self._alt_m = t_alt
            self._target = None
            self._speed_mps = 0.0
            if self._flight_state == "enroute":
                self._flight_state = "holding"
                self._publish_event("arrived", "info", self._active_mission_id)
            elif self._flight_state == "returning":
                self._alt_m = 0.0
                self._flight_state = "landed"
                self._publish_event("landed", "info", self._active_mission_id)
        else:
            frac = step_dist / dist
            self._lat += (t_lat - self._lat) * frac
            self._lng += (t_lng - self._lng) * frac
            self._alt_m = t_alt
            self._battery_pct = max(5.0, self._battery_pct - 0.05)

    def _publish_telemetry(self) -> None:
        assert self._config is not None
        if not self._transport.connected:
            return
        self._seq += 1
        payload = {
            "schema_version": "1.0",
            "drone_id": self._config.drone_id,
            "jurisdiction": self._config.jurisdiction,
            "timestamp": _utc_now_iso(),
            "seq": self._seq,
            "position": {
                "lat": round(self._lat, 6),
                "lng": round(self._lng, 6),
                "source": "sim",
            },
            "height_agl_m": round(self._alt_m, 2),
            "heading_deg": round(self._heading_deg, 1),
            "ground_speed_mps": round(self._speed_mps, 2),
            "battery_pct": round(self._battery_pct, 2),
            "gps_fix": "3d",
            "gps_accuracy_m": 1.0,
            "link_quality_pct": 0 if self._link_lost else 99,
            "flight_state": self._flight_state,
        }
        self._transport.publish(self._topic("telemetry"), json.dumps(payload), qos=0, retain=False)

    def _loop(self) -> None:
        assert self._config is not None
        interval = 1.0 / max(1.0, self._config.telemetry_hz)
        last = time.monotonic()
        while not self._stop_event.wait(interval):
            now = time.monotonic()
            dt = now - last
            last = now
            with self._lock:
                self._step_physics(dt)
                try:
                    self._publish_telemetry()
                except ConnectionError:
                    pass
