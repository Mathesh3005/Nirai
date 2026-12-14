# Spec: M4 — Missions, Signed Approval Gate & Failsafes

## Goal
Implement the server-enforced mission lifecycle (`draft` -> `approved` -> `active` -> `completed` | `aborted`), live pre-flight checks (PostGIS/polygon airspace zones, weather, battery, link status), the Ed25519-signed Approval Gate (requiring two distinct operators for yellow zones and blocking red zones), MQTT `cmd` publishing, `ack`/`events` state feedback, and a 1,000-malformed-command fuzz test proving zero unauthorized launches.

## Files Allowed to Change
- `docs/specs/m4-missions-approval-gate.md`
- `services/core-api/**`
- `infra/caddy/Caddyfile`

Do **not** modify `backend/`, `dashboard/`, or `android/`.

## Endpoints & Flows
- `POST /v1/missions` (`operator` | `supervisor` | `admin`) — creates a `draft` mission (`goto` | `orbit`, optional `caseId`, `pilotInCommand`, target coordinates).
- `GET /v1/missions` / `GET /v1/missions/:id` (`police` | `operator` | `supervisor` | `admin`).
- `GET /v1/missions/:id/preflight` (`operator` | `supervisor` | `admin`) — returns live checklist: airspace zone (`green` | `yellow` | `red`), weather snapshot, drone online/battery/limits, and `approvalsRequired` (1 for green, 2 distinct operators for yellow, blocked for red).
- `POST /v1/missions/:id/approve` (`operator` | `supervisor` | `admin`) — **Approval Gate**: checks all preflight gates, enforces dual distinct operator approvals on yellow zones, writes `approvals` row, signs `cmd` with Ed25519 (60s TTL), validates against `packages/contract/schemas/cmd.schema.json`, publishes to MQTT `cmd` topic, and transitions linked case (`unit_assigned`/`drone_requested` -> `airborne`).
- `POST /v1/cases/:id/dispatch-drone` (`operator` | `supervisor` | `admin`) — replaces legacy unauthenticated dispatch; creates/evaluates mission strictly through the Approval Gate.
- `POST /v1/missions/:id/abort` & `POST /v1/drones/:id/recall` (`police` | `operator` | `supervisor` | `admin`) — issues signed `return`/`abort` command and marks mission `aborted`.

## Failure Cases & Acceptance Criteria
1. Unauthenticated or `civilian`/`police` calls to `/v1/missions/:id/approve` or `/v1/cases/:id/dispatch-drone` return `401` / `403`.
2. Red airspace zone blocks launch (`403` / `409`) with zero `cmd` messages published.
3. Yellow airspace zone blocks launch on 1 approval and rejects a second approval from the same operator (`409`); succeeds only when a second distinct operator approves.
4. Drone offline or battery < 25% or weather outside limits blocks launch (`409`).
5. Case still in `raised` or `verifying` cannot launch a drone (`409`).
6. Fuzz suite of 1,000 random/malformed/forged/unauthenticated launch requests produces **0** launches and **0** MQTT `cmd` publications.
7. Inbound `events` (`arrived`) transitions linked `airborne` case to `on_scene` via `drone_telemetry` actor; `ack` (`completed`) completes the mission; `return_started` / `geofence_breach` / `link_lost` / `low_battery` triggers failsafe alerts.
