# NIRAI Evidence Pack & Reproduction Guide

> **Honest Scope & Limits:** Passing tests with the Python simulator (`adapters/sim-python/`) or carried-mode Android phone (`android/drone/`) proves the end-to-end **software contract, security gates, and workflow**. It does **not** prove airworthiness, flight stability, or DGCA regulatory clearance.

## 1. Clean-Clone Verification Commands

Run each check from the repository root (`nirai-c2-system/`):

1. **Drone Contract Schemas & Multi-Language Codegen (23 tests)**
   ```bash
   cd packages/contract && npm ci && npm run generate:check && npm run typecheck && npm test
   ```
2. **Core API, RBAC, Case State Machine, 1,000-Command Fuzz Gate & Integration Gateway (16 tests)**
   ```bash
   cd services/core-api && npm ci && npm run typecheck && npm run build && npm test
   ```
3. **Drone Adapter Conformance Suite (5 criteria)**
   ```bash
   python tests/conformance/run_conformance.py
   ```
4. **Dashboard Build (Zero Firebase)**
   ```bash
   cd dashboard && npm ci && npm run build
   ```
5. **Full Local Stack (Postgres + PostGIS, Mosquitto, MediaMTX, Caddy, Core API)**
   ```bash
   docker compose -f infra/docker-compose.yml up --build
   ```

## 2. 10-Minute Reviewer Demo Script

1. **Civilian SOS:** Citizen authenticates via `/v1/auth/otp/request` + `/v1/auth/otp/verify` and triggers `POST /v1/sos` with a UUID `idempotencyKey`.
2. **Operator Triage & Assignment:** Operator logs into the dashboard (`POST /v1/auth/operator/login` with password + 6-digit TOTP), verifies the case, and assigns an on-duty officer.
3. **Approval Gate:** Operator requests drone dispatch; the gate checks airspace (`VOMM-RED-01` blocked, `TN-YELLOW-SECRETARIAT` requires 2 distinct operators, green allows 1), weather, and battery, then publishes an Ed25519-signed `cmd` (60s TTL).
4. **Failsafe & Video:** Simulated or carried-mode drone streams telemetry (`sim` vs `gps` badge) and video (MediaMTX WHEP), and link-cut triggers `return_started`.
5. **Audit Chain Verification:** Click **Verify Audit Chain** (`GET /v1/audit/verify`) to confirm SHA-256 chain integrity, then alter a row in Postgres to observe tamper detection fail.
