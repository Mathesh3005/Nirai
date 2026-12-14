# AGENTS.md — NIRAI Engineering Rules & AI-Driven Workflow

This repository follows a spec-first, test-gated, incremental build on top of the existing prototype (`backend/`, `dashboard/`, `android/`). Every AI agent and contributor must follow these rules without exception.

## 1. Non-Negotiable Rules

1. **One slice per branch:** Keep each change scoped to a single, reviewable slice defined in `docs/specs/`.
2. **Never change the contract silently:** `packages/contract/` is the single source of truth for MQTT topics and message schemas. Any change requires updating the spec, regenerating TypeScript/Kotlin/Python types, and updating valid + invalid schema tests.
3. **No secrets in code:** Never commit API keys, passwords, tokens, private keys, or service-account files. Use environment variables (`process.env.*`, `import.meta.env.VITE_*`, or build-time config) and keep `firestore.rules` set to deny direct client access.
4. **No route without a role check:** Every new endpoint in `services/core-api/` must enforce server-verified authentication and explicit RBAC authorization (except `/health` and explicit public auth endpoints).
5. **Only the approval gate publishes to `cmd`:** No automated triage, background job, or unauthenticated endpoint may dispatch a drone. Commands require an operator-authorized, Ed25519-signed, short-lived approval token verified both by the core and by the drone adapter.
6. **Never weaken a test to make it pass:** Failing tests indicate a bug in implementation or a spec mismatch—never relax assertions, skip tests, or mock away security checks to turn CI green.
7. **State limits honestly:** Passing tests on a phone-drone node or simulator prove the software workflow only, not real flightworthiness or regulatory clearance.

## 2. Slice Development Loop

1. **Specify:** Write a short spec in `docs/specs/<slice>.md` covering: goal, files allowed to change, contract messages touched, and failure cases.
2. **Test first:** Write failing tests derived from the spec and review them before writing implementation code.
3. **Implement:** Write the minimum clean implementation to pass the tests without modifying the test expectations.
4. **Verify:** Run type-checks, unit/integration tests, schema validation, secret scanning (`gitleaks`), and static analysis (`semgrep`).
5. **Review & record:** Inspect the diff and update this file if a new invariant or architectural boundary is introduced.

## 3. Paths Requiring Line-by-Line Human Review

Changes touching any of the following require explicit human line-by-line review before merge:

- Authentication, TOTP, JWT issuance, and RBAC middleware
- The drone launch approval gate and mission state machine transitions
- Ed25519 / HMAC signature creation and verification
- PostgreSQL / PostGIS schema migrations and row-level security policies
- Inbound/outbound integration webhook verification
- Any file under `packages/contract/`

## 4. Target Repository Layout

```text
packages/contract/      # AsyncAPI + JSON Schemas and generated TS/Kotlin/Python types
services/core-api/      # TypeScript modular backend (Postgres + PostGIS + Zod + WS)
adapters/sim-python/    # Virtual drone & reference adapter
tests/conformance/      # Shared adapter conformance suite
infra/                  # Docker Compose (reverse proxy, Postgres/PostGIS, Mosquitto, MediaMTX)
docs/specs/             # Per-slice specifications
backend/                # Legacy Express server (retired route-by-route via proxy)
dashboard/              # React + TypeScript C2 UI (migrated incrementally to core-api)
android/app/            # Civilian & Police Android app
android/drone/          # Separate NIRAI Drone app (M5+)
android/common/         # Shared generated types & networking (M5+)
```
