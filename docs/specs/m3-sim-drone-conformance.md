# Spec: M3 — Drone Enrollment, Telemetry Ingestion, Python Sim Adapter & Conformance Suite

## Goal
Implement authenticated drone enrollment and fleet/telemetry ingestion in `services/core-api/`, build the reference virtual drone adapter in `adapters/sim-python/` implementing the 5-method adapter interface over MQTT, and deliver `tests/conformance/` verifying every contract requirement and failsafe behavior.

## Files Allowed to Change
- `docs/specs/m3-sim-drone-conformance.md`
- `services/core-api/**`
- `adapters/sim-python/**`
- `tests/conformance/**`
- `infra/caddy/Caddyfile`
- `.github/workflows/ci.yml`

Do **not** modify `backend/`, `dashboard/`, or `android/`.

## Core API Additions
- Migration `003_m3_drones.sql`: adds `drone_enrollments` (one-time token hash, expiry, consumed flag) and drone telemetry/capabilities columns (`adapter_name`, `adapter_version`, `capabilities_json`, `battery_pct`, `altitude_m`, `heading_deg`, `speed_mps`, `flight_state`, `position_source`).
- `POST /v1/drones/enroll` (`admin` / `supervisor` only): creates a pending drone enrollment with a one-time token (15 min expiry).
- `POST /v1/drones/enroll/complete` (one-time token auth): registers the drone's Ed25519 public key and returns `drone_id`, `jurisdiction`, MQTT topic prefix, and the Core API's Ed25519 public key (`public_key_id`, `public_key_pem`) so the drone can verify `cmd` approvals locally.
- `GET /v1/drones/fleet` (`police` / `operator` / `supervisor` / `admin`): lists enrolled drones with live state, battery, position, and `position_source` (`gps` or `sim`).
- `DroneIngestor` (`services/core-api/src/mqtt/droneIngestor.ts`): subscribes to `nirai/v1/+/drones/+/+`, validates incoming `capabilities`, `telemetry`, `events`, `ack`, `video`, and `status` payloads against `packages/contract/schemas/*.schema.json`, persists updates, and broadcasts `DRONES_UPDATED` over WebSocket.

## Python Adapter (`adapters/sim-python/`)
Implements the standard 5-method adapter interface:
- `connect(config)`
- `capabilities()`
- `start()`
- `handle(command)` -> returns `ack` (`accepted` | `rejected` | `completed`)
- `stop()`

Behavior:
- Publishes `capabilities` (retained), `status` (online + LWT offline), and `telemetry` at >= 1 Hz (`position.source = "sim"`).
- Verifies Ed25519 approval signature, `expires_at`, and `drone_id` before executing any `cmd`; rejects missing/forged/expired approvals and deduplicates repeated `command_id`s across reconnects.
- Simulates `goto` movement to target coordinates, emitting `armed`, `takeoff`, `arrived` events in order.
- Triggers `return_started` failsafe and enters `returning` when link heartbeat/broker link is lost.

## Failure Cases & Acceptance Criteria
1. Unauthenticated or non-admin calls to `POST /v1/drones/enroll` return `401` / `403`.
2. Reusing or forging an enrollment token fails with `401`.
3. Invalid telemetry payloads are rejected by the ingestor and never overwrite valid fleet state.
4. `tests/conformance/` verifies all 5 conformance criteria against `adapters/sim-python/` and exits non-zero on any failure.
