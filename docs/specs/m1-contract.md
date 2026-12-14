# Spec: M1 Slice 1 — Drone Contract (`packages/contract`)

## Goal
Define the single source-of-truth contract for all drone-to-core and core-to-drone MQTT messaging using AsyncAPI and JSON Schema, generate TypeScript, Kotlin, and Python types from those schemas, and verify every schema with automated positive and negative fixture tests.

## Files Allowed to Change
- `docs/specs/m1-contract.md`
- `packages/contract/**`

Do **not** modify `backend/`, `dashboard/`, or `android/` in this slice.

## Contract Messages & Topics
Topic pattern: `nirai/v1/{jurisdiction}/drones/{drone_id}/{message}`

Units: SI (`m`, `m/s`, `deg`). Coordinates: WGS84 (`lat`, `lng`). Timestamps: UTC ISO-8601 (`date-time`). Every payload includes `schema_version: "1.0"`.

| Message | Direction | QoS / Retained | Key Fields |
|---|---|---|---|
| `capabilities` | Drone -> Core | QoS 1, Retained | `vehicle_type`, `adapter_name`, `adapter_version`, `supported_commands`, `limits`, `camera` |
| `telemetry` | Drone -> Core | QoS 0 | `seq`, `position` (`lat`, `lng`, `source`), `height_agl_m`, `heading_deg`, `ground_speed_mps`, `battery_pct`, `gps_fix`, `gps_accuracy_m`, `link_quality_pct`, `flight_state` |
| `events` | Drone -> Core | QoS 1 | `event_id`, `event_type`, `severity`, `mission_id`, `details` |
| `cmd` | Core -> Drone | QoS 1 | `command_id`, `mission_id`, `command_type`, `parameters`, `approval` (`approval_id`, `operator_id`, `issued_at`, `expires_at`, `airspace_weather_hash`, `signature`, `public_key_id`) |
| `ack` | Drone -> Core | QoS 1 | `command_id`, `mission_id`, `status` (`accepted` \| `rejected` \| `completed`), `reason` |
| `video` | Drone -> Core | QoS 1 | `protocol`, `relay_path`, `codec`, `resolution`, `fps`, `audio_included` |
| `status` (LWT) | Broker/Drone -> Core | QoS 1, Retained | `online`, `reason` (`online` \| `clean_disconnect` \| `unexpected_disconnect`) |

## Failure Cases & Acceptance Criteria
1. Every schema must accept its valid fixture (`fixtures/<msg>/valid.json`).
2. Every schema must reject missing required fields (`invalid_missing.json`) and invalid types/ranges/enums (`invalid_bad_values.json`).
3. `cmd` without a complete `approval` object (signature, expiry, operator ID) must fail validation.
4. `telemetry` with out-of-range WGS84 coordinates, negative altitude/speed, or invalid `position.source` (`gps` | `sim` only) must fail validation.
5. Generated TypeScript, Kotlin, and Python files must match the generator output without drift.
