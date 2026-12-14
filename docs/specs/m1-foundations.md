# Spec: M1 Slice 2 — Local Foundations (`infra/` & `services/core-api`)

## Goal
Stand up the local Docker Compose infrastructure (reverse proxy, PostgreSQL + PostGIS, Mosquitto MQTT broker, MediaMTX video relay) and the TypeScript `services/core-api` skeleton with Zod config validation, Postgres/PostGIS migrations, health/readiness endpoints, and reverse-proxy routing alongside the legacy `backend/` server.

## Files Allowed to Change
- `docs/specs/m1-foundations.md`
- `infra/**`
- `services/core-api/**`
- `.github/workflows/ci.yml`
- `.gitignore`

Do **not** modify `backend/`, `dashboard/`, or `android/`.

## Reverse Proxy Routing (`/v1`)
The reverse proxy listens on a single entrypoint (`:8080`) and routes incrementally:
- `/healthz` and `/v1/core/*` (and migrated `/v1` route groups as M2–M5 roll out) -> `core-api:4100`
- Existing prototype `/v1/*` and WebSocket `/` -> legacy `backend:4000` (or host/container backend)

## Core API Skeleton (`services/core-api`)
- TypeScript + Express + Zod + `pg` + `ws`
- Endpoints in M1:
  - `GET /health` (liveness)
  - `GET /health/ready` (verifies Postgres + PostGIS connectivity)
  - `GET /v1/meta/contract` (reports supported `schema_version` and jurisdiction)
- Initial Postgres + PostGIS migration (`migrations/001_init.sql`):
  - `users`, `cases`, `case_events` (hash-chained append-only), `officers`, `drones`, `drone_missions`, `approvals`, `evidence`, `airspace_zones`, `outbox_events`

## Failure Cases & Acceptance Criteria
1. `docker compose -f infra/docker-compose.yml config` validates cleanly.
2. `services/core-api` fails fast on invalid environment variables via Zod.
3. Unit and HTTP integration tests (Vitest + Supertest) pass for `/health`, `/health/ready` (healthy and DB-unavailable 503 cases), and `/v1/meta/contract`, plus RBAC middleware denial when no token is provided on protected routes.
4. `tsc --noEmit` and `npm run build` succeed cleanly in `services/core-api`.
