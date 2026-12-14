# NIRAI — Networked Intelligent Rapid-Response & AI-Driven Infrastructure

**NIRAI** is an end-to-end public safety and emergency response Command & Control (C2) platform combining a citizen/police mobile app, a real-time C2 operator dashboard, a verified backend API, and a drone dispatch & telemetry pipeline.

---

## Core Capabilities

- **Citizen & Police Mobile App (`android/app`)**: Phone-OTP authentication with server-assigned roles (`civilian`, `police`), live SOS distress reporting, case status tracking, and officer location updates.
- **Phone-as-Drone / Drone Node (`android/drone`)**: Companion Android application that streams telemetry over MQTT and verifies Ed25519-signed launch approval tokens using shared contract models (`android/common`).
- **Command & Control Dashboard (`dashboard`)**: Real-time operational map (Leaflet), live case triage, officer & drone fleet tracking, WebRTC/media streaming, audit log verification, and operator dispatch workflows.
- **Core API (`services/core-api`)**: Modular TypeScript/Express service backed by PostgreSQL + PostGIS, enforcing RBAC, case state machine transitions, tamper-evident hash-chained audit logs, Ed25519-signed drone launch approval gates, and HMAC-signed integration webhooks.
- **Contract-First Messaging (`packages/contract`)**: AsyncAPI + JSON Schemas with generated TypeScript, Kotlin, and Python types for all MQTT drone topics (`telemetry`, `status`, `capabilities`, `cmd`, `ack`, `events`, `video`).
- **Virtual Drone Simulator & Conformance Suite (`adapters/sim-python`, `tests/conformance`)**: Python reference drone adapter and automated conformance tests.

---

## Technology Stack

| Layer | Technologies |
| --- | --- |
| **Core Backend (`services/core-api`)** | Node.js, TypeScript, Express, Zod, PostgreSQL + PostGIS (`pg`), WebSockets (`ws`), MQTT (`mqtt`), JWT (`jsonwebtoken`), Helmet, Vitest, Supertest |
| **Legacy Backend (`backend`)** | Node.js, Express, Firebase Admin SDK |
| **C2 Dashboard (`dashboard`)** | React 18, TypeScript, Vite, Tailwind CSS, Leaflet / React-Leaflet, Lucide Icons, Firebase |
| **Android Apps (`android/app`, `android/drone`, `android/common`)** | Kotlin, Jetpack Compose (Material 3), Coroutines, Gradle (AGP 8.2.2, JVM 17), Google Play Services Location, HiveMQ MQTT Client, BouncyCastle (Ed25519) |
| **Contract & Codegen (`packages/contract`)** | AsyncAPI, JSON Schema, Ajv, TypeScript / Kotlin / Python type generators |
| **Drone Simulator & Tests (`adapters/sim-python`, `tests/`)** | Python, pytest, k6 (load testing) |
| **Infrastructure (`infra/`)** | Docker & Docker Compose, PostGIS (`postgis/postgis:16-3.4-alpine`), Eclipse Mosquitto (`2.0`), MediaMTX (`1.9.3` — RTSP/HLS/WebRTC), Caddy reverse proxy |

---

## Repository Layout

```text
nirai-c2-system/
├── android/
│   ├── app/                # Civilian & Police Android app (Jetpack Compose)
│   ├── drone/              # NIRAI Drone Android node app
│   └── common/             # Shared Ed25519 verifier & generated contract models
├── backend/                # Legacy Express server (retired route-by-route)
├── dashboard/              # React + TypeScript + Tailwind C2 dashboard
├── docs/                   # Specs, OpenAPI, security threat model, evidence notes
├── infra/                  # Docker Compose (PostGIS, Mosquitto, MediaMTX, Caddy)
├── packages/contract/      # AsyncAPI, JSON Schemas, and TS/Kotlin/Python codegen
├── scripts/                # Helper build scripts for dashboard & Android apps
├── services/core-api/      # Modular TypeScript Core API (Postgres/PostGIS + WS + MQTT)
├── adapters/sim-python/    # Python virtual drone & reference adapter
├── tests/                  # Conformance (pytest) and load (k6) test suites
└── tools/                  # Mock partner integration client
```

---

## Quick Start

### 1. Infrastructure & Core API (Docker)

```bash
cd infra
cp .env.example .env
docker compose up -d
```

### 2. Core API (Local Development & Tests)

```bash
cd services/core-api
npm install
npm run typecheck
npm test
```

> **Note:** Operator login supports TOTP 2FA (`TOTP_ENABLED=true`). By default in non-test environments, `TOTP_ENABLED` is temporarily `false` (and `VITE_TOTP_ENABLED` in `dashboard/` defaults to `false`). Set both to `true` to re-enable TOTP.

### 3. Build Dashboard

Stops any running Vite/dashboard process and builds `dashboard/dist`:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\build-dashboard.ps1
```

On Linux/macOS:

```bash
./scripts/build-dashboard.sh
```

### 4. Build Both Android Applications (`:app` and `:drone`)

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\build-android.ps1
```

Or run Gradle directly inside `android/`:

```powershell
cd android
.\gradlew.bat buildAllAndroidApps
# For release APKs:
.\gradlew.bat buildAllAndroidAppsRelease
```

---

## Engineering & Security Principles

See [AGENTS.md](AGENTS.md) for the full workflow and invariants, including:
- Server-verified authentication and explicit RBAC on all protected routes.
- Human-authorized, Ed25519-signed approval tokens required for any drone launch command.
- Tamper-evident hash-chained audit logs for case and mission events.
- Contract-first schema validation across TypeScript, Kotlin, and Python.
