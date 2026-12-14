# Spec: M2 — Identity, Roles, Case State Machine & Civilian App Migration

## Goal
Replace unauthenticated in-memory `auth/otp/*`, `sos`, `cases/*`, `officers/*`, and `geo/nearby` routes with PostgreSQL + PostGIS persistence, server-enforced RBAC + TOTP authentication, a strict transactional case state machine with hash-chained `case_events`, and migrate the Android civilian login/SOS client onto the new API via the reverse proxy.

## Files Allowed to Change
- `docs/specs/m2-identity-and-cases.md`
- `services/core-api/**`
- `infra/caddy/Caddyfile`
- `android/app/src/main/java/org/nirai/app/network/NiraiApi.kt`
- `android/app/src/main/java/org/nirai/app/ui/screens/AuthScreen.tsx` (actually `.kt`)
- `android/app/src/main/java/org/nirai/app/ui/screens/AuthScreen.kt`
- `android/app/src/main/java/org/nirai/app/MainActivity.kt`

Do **not** modify `backend/` or `dashboard/` in this slice.

## Endpoints Migrated to `services/core-api`
- `POST /v1/auth/otp/request` — issues 6-digit OTP stored as SHA-256 hash in `otp_challenges` (5 min expiry).
- `POST /v1/auth/otp/verify` — verifies OTP hash, ignores any client-supplied role, issues JWT with server-stored `role`.
- `POST /v1/auth/operator/login` — verifies email/phone + scrypt password hash + RFC 6238 TOTP for `operator` / `supervisor` / `admin`.
- `POST /v1/admin/users/grant-role` — `admin`-only endpoint to elevate/assign `police`, `operator`, `supervisor`, or `admin` with badge ID.
- `POST /v1/sos` — authenticated SOS creation with UUID `idempotency_key` (safe retries, no duplicates), persisted in Postgres + PostGIS and hash-chained in `case_events`.
- `GET /v1/cases` — `police` / `operator` / `supervisor` / `admin` only.
- `GET /v1/cases/:id` — civilian may read only their own reported case; `police`+ may read any case.
- `POST /v1/cases/:id/verify` — `operator` / `supervisor` / `admin` (`raised` -> `verifying` or `false_alarm`).
- `POST /v1/cases/:id/assign` — `operator` / `supervisor` / `admin` / `police` (`verifying` -> `unit_assigned`, requires `on_duty = true`).
- `POST /v1/cases/:id/cancel` — civilian (own case) or `operator`+ (`raised|verifying|unit_assigned|drone_requested|airborne|on_scene` -> `false_alarm`).
- `POST /v1/cases/:id/resolve` — `operator` / `supervisor` / `admin` / `police` (any open state -> `resolved`).
- `POST /v1/officers/location`, `POST /v1/officers/:id/duty`, `GET /v1/officers/nearby`, `GET /v1/geo/nearby` — PostGIS `ST_DWithin` / `ST_Distance` queries (no `Math.random()`).
- `GET /v1/audit/verify` — `operator` / `supervisor` / `admin` recomputes and verifies the SHA-256 chain in `case_events`.

## Case State Machine Transitions
- `raised` -> `verifying` | `false_alarm` | `resolved`
- `verifying` -> `unit_assigned` | `false_alarm` | `resolved`
- `unit_assigned` -> `drone_requested` | `false_alarm` | `resolved`
- `drone_requested` -> `false_alarm` | `resolved` (`airborne` reserved for M4 signed approval gate)
- `airborne` -> `on_scene` | `false_alarm` | `resolved` (only M3/M4 telemetry moves to `on_scene`)
- `on_scene` -> `resolved` | `false_alarm`

## Failure Cases & Acceptance Criteria
1. Wrong or expired OTP fails with `401`.
2. Passing `role: "police"` or `"admin"` to `/v1/auth/otp/verify` never grants elevated privileges; user receives `civilian` unless already elevated by an `admin`.
3. Operator login without a valid TOTP code fails with `401`.
4. Unauthenticated calls to `/v1/sos`, `/v1/cases`, `/v1/officers/*`, `/v1/geo/nearby`, `/v1/audit/verify` return `401`; unauthorized roles return `403`.
5. Invalid state transitions (e.g. `raised` -> `unit_assigned` skipping `verifying`, or cancelling a `resolved` case) return `409 Conflict`.
6. Repeated `POST /v1/sos` with the same `idempotencyKey` returns the existing case without creating a second row.
7. Tampering with a row in `case_events` causes `GET /v1/audit/verify` to report `valid: false`.
