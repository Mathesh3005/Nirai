from __future__ import annotations

import base64
import json
import sys
import time
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import jsonschema
import pytest
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat

REPO_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT / "adapters" / "sim-python"))
sys.path.insert(0, str(REPO_ROOT / "packages" / "contract" / "generated" / "python"))

from nirai_contract import CONTRACT_SCHEMA_VERSION, build_drone_topic  # noqa: E402
from nirai_sim import (  # noqa: E402
    AdapterConfig,
    InMemoryBroker,
    InMemoryMqttTransport,
    SimDroneAdapter,
    canonical_approval_message,
)

SCHEMAS_DIR = REPO_ROOT / "packages" / "contract" / "schemas"


def load_schemas() -> dict[str, dict[str, Any]]:
    schemas: dict[str, dict[str, Any]] = {}
    for name in ("capabilities", "telemetry", "events", "cmd", "ack", "video", "status"):
        schemas[name] = json.loads((SCHEMAS_DIR / f"{name}.schema.json").read_text(encoding="utf-8"))
    return schemas


def sign_command(
    private_key: Ed25519PrivateKey,
    *,
    drone_id: str = "drone-sim-01",
    jurisdiction: str = "tn-chennai",
    command_type: str = "goto",
    lat: float = 13.0840,
    lng: float = 80.2720,
    ttl_seconds: int = 60,
    command_id: str | None = None,
    mission_id: str | None = None,
) -> dict[str, Any]:
    now = datetime.now(timezone.utc)
    issued_at = now.isoformat().replace("+00:00", "Z")
    expires_at = (now + timedelta(seconds=ttl_seconds)).isoformat().replace("+00:00", "Z")

    cmd: dict[str, Any] = {
        "schema_version": CONTRACT_SCHEMA_VERSION,
        "command_id": command_id or str(uuid.uuid4()),
        "mission_id": mission_id or str(uuid.uuid4()),
        "drone_id": drone_id,
        "jurisdiction": jurisdiction,
        "timestamp": issued_at,
        "command_type": command_type,
        "parameters": {
            "lat": lat,
            "lng": lng,
            "altitude_m": 40.0,
            "speed_mps": 12.0,
        },
        "approval": {
            "approval_id": str(uuid.uuid4()),
            "operator_id": "op-tnp-4029",
            "issued_at": issued_at,
            "expires_at": expires_at,
            "airspace_weather_hash": "a" * 64,
            "signature": "placeholder",
            "public_key_id": "nirai-gate-ed25519-v1",
        },
    }
    sig = private_key.sign(canonical_approval_message(cmd))
    cmd["approval"]["signature"] = base64.b64encode(sig).decode("ascii")
    return cmd


@pytest.fixture()
def harness():
    schemas = load_schemas()
    core_priv = Ed25519PrivateKey.generate()
    core_pub_pem = core_priv.public_key().public_bytes(
        Encoding.PEM, PublicFormat.SubjectPublicKeyInfo
    ).decode("utf-8")

    broker = InMemoryBroker()
    captured: list[tuple[str, dict[str, Any]]] = []

    observer = InMemoryMqttTransport(broker, "conformance-observer")
    observer.connect()
    observer.subscribe("nirai/v1/+/drones/+/+", lambda t, p: captured.append((t, json.loads(p))))

    adapter_transport = InMemoryMqttTransport(broker, "drone-sim-01")
    adapter = SimDroneAdapter(adapter_transport)
    config = AdapterConfig(
        drone_id="drone-sim-01",
        jurisdiction="tn-chennai",
        core_public_key_pem=core_pub_pem,
        home_lat=13.0827,
        home_lng=80.2707,
        telemetry_hz=4.0,  # >= 1 Hz
        step_speed_mps=500.0,
    )
    adapter.connect(config)
    adapter.start()

    yield {
        "schemas": schemas,
        "core_priv": core_priv,
        "broker": broker,
        "observer": observer,
        "adapter": adapter,
        "captured": captured,
    }

    adapter.stop()
    observer.disconnect()


def _messages_of(captured: list[tuple[str, dict[str, Any]]], channel: str) -> list[dict[str, Any]]:
    suffix = f"/{channel}"
    return [p for t, p in captured if t.endswith(suffix)]


def test_1_publishes_valid_capabilities_and_telemetry_at_1hz_or_better(harness):
    time.sleep(1.1)
    schemas = harness["schemas"]
    captured = harness["captured"]

    caps = _messages_of(captured, "capabilities")
    telem = _messages_of(captured, "telemetry")
    statuses = _messages_of(captured, "status")

    assert len(caps) >= 1
    assert len(telem) >= 2  # at least 1 Hz
    assert any(s["online"] is True for s in statuses)

    for msg in caps:
        jsonschema.validate(msg, schemas["capabilities"])
    for msg in telem:
        jsonschema.validate(msg, schemas["telemetry"])
    for msg in statuses:
        jsonschema.validate(msg, schemas["status"])


def test_2_rejects_missing_forged_and_expired_approvals(harness):
    schemas = harness["schemas"]
    core_priv: Ed25519PrivateKey = harness["core_priv"]
    adapter: SimDroneAdapter = harness["adapter"]
    captured = harness["captured"]

    # Missing approval
    missing_cmd = sign_command(core_priv)
    del missing_cmd["approval"]
    ack_missing = adapter.handle(missing_cmd)
    assert ack_missing["status"] == "rejected"
    jsonschema.validate(ack_missing, schemas["ack"])

    # Forged signature (signed with wrong key)
    rogue_priv = Ed25519PrivateKey.generate()
    forged_cmd = sign_command(rogue_priv)
    ack_forged = adapter.handle(forged_cmd)
    assert ack_forged["status"] == "rejected"
    assert "signature" in ack_forged["reason"]
    jsonschema.validate(ack_forged, schemas["ack"])

    # Expired approval
    expired_cmd = sign_command(core_priv, ttl_seconds=-10)
    ack_expired = adapter.handle(expired_cmd)
    assert ack_expired["status"] == "rejected"
    assert "expired" in ack_expired["reason"]
    jsonschema.validate(ack_expired, schemas["ack"])

    # No flight events emitted
    events = _messages_of(captured, "events")
    assert events == []


def test_3_executes_goto_and_emits_ordered_events(harness):
    schemas = harness["schemas"]
    core_priv: Ed25519PrivateKey = harness["core_priv"]
    broker: InMemoryBroker = harness["broker"]
    captured = harness["captured"]

    cmd = sign_command(core_priv, lat=13.0840, lng=80.2720)
    jsonschema.validate(cmd, schemas["cmd"])
    broker.publish(build_drone_topic("tn-chennai", "drone-sim-01", "cmd"), json.dumps(cmd), qos=1)

    deadline = time.monotonic() + 3.0
    while time.monotonic() < deadline:
        ev_types = [e["event_type"] for e in _messages_of(captured, "events")]
        if "arrived" in ev_types:
            break
        time.sleep(0.05)

    events = _messages_of(captured, "events")
    for ev in events:
        jsonschema.validate(ev, schemas["events"])

    assert [e["event_type"] for e in events] == ["armed", "takeoff", "arrived"]
    acks = _messages_of(captured, "ack")
    assert any(a["command_id"] == cmd["command_id"] and a["status"] == "accepted" for a in acks)


def test_4_starts_return_when_link_cut(harness):
    schemas = harness["schemas"]
    core_priv: Ed25519PrivateKey = harness["core_priv"]
    adapter: SimDroneAdapter = harness["adapter"]
    captured = harness["captured"]

    cmd = sign_command(core_priv, lat=13.0950, lng=80.2850)
    ack = adapter.handle(cmd)
    assert ack["status"] == "accepted"

    time.sleep(0.3)
    adapter.simulate_link_cut()
    time.sleep(0.35)

    events = _messages_of(captured, "events")
    for ev in events:
        jsonschema.validate(ev, schemas["events"])

    ev_types = [e["event_type"] for e in events]
    assert "link_lost" in ev_types
    assert "return_started" in ev_types


def test_5_reconnects_after_broker_restart_without_duplicating_commands(harness):
    core_priv: Ed25519PrivateKey = harness["core_priv"]
    broker: InMemoryBroker = harness["broker"]
    captured = harness["captured"]

    cmd = sign_command(core_priv, lat=13.0840, lng=80.2720)
    cmd_topic = build_drone_topic("tn-chennai", "drone-sim-01", "cmd")
    broker.publish(cmd_topic, json.dumps(cmd), qos=1)
    time.sleep(0.3)

    events_before = [e["event_type"] for e in _messages_of(captured, "events")]
    assert events_before[:2] == ["armed", "takeoff"]

    # Simulate broker restart & QoS-1 redelivery of the same command_id
    broker.restart()
    # Observer reconnects to observe post-restart traffic
    harness["observer"].connect()
    time.sleep(0.3)
    broker.publish(cmd_topic, json.dumps(cmd), qos=1)
    time.sleep(0.3)

    events_after = [e["event_type"] for e in _messages_of(captured, "events")]
    assert events_after.count("armed") == 1
    assert events_after.count("takeoff") == 1

    # Telemetry continues after reconnect
    telem_count_mid = len(_messages_of(captured, "telemetry"))
    time.sleep(0.4)
    assert len(_messages_of(captured, "telemetry")) > telem_count_mid
