<div align="center">

  <h1>🛡️ NIRAI — Command &amp; Control System</h1>
  <p><strong>Networked Intelligent Rapid-response &amp; AI-driven Infrastructure</strong></p>
  <p>
    A public-safety response prototype unifying civilian &amp; police Android apps, a real-time Command &amp; Control dashboard, a modular TypeScript/PostGIS Core API, Ed25519-signed drone dispatch approvals, and an MQTT-driven drone telemetry simulator.
  </p>

  <p>
    <img src="https://img.shields.io/badge/Release-v1.0%20(14%20Dec%202026)-16a34a?style=for-the-badge" alt="Release: v1.0" />
    <img src="https://img.shields.io/badge/Core%20API-TypeScript%20%7C%20Express-3178c6?style=for-the-badge&logo=typescript&logoColor=white" alt="Core API" />
    <img src="https://img.shields.io/badge/Dashboard-React%2018%20%7C%20Vite-61dafb?style=for-the-badge&logo=react&logoColor=black" alt="Dashboard" />
    <img src="https://img.shields.io/badge/Android-Kotlin%20%7C%20Compose-7f52ff?style=for-the-badge&logo=kotlin&logoColor=white" alt="Android" />
    <img src="https://img.shields.io/badge/Database-PostgreSQL%2016%20%2B%20PostGIS-336791?style=for-the-badge&logo=postgresql&logoColor=white" alt="PostgreSQL PostGIS" />
    <img src="https://img.shields.io/badge/Messaging-MQTT%20%7C%20WebSocket-660066?style=for-the-badge&logo=eclipsemosquitto&logoColor=white" alt="MQTT" />
  </p>

  <p>
    <a href="#-about-the-project">About</a> •
    <a href="#-how-it-works">How It Works</a> •
    <a href="#-technology-stack">Tech Stack</a> •
    <a href="#-exact-system-design">System Design</a> •
    <a href="#-horizontal-scaling-plan">Horizontal Scaling</a> •
    <a href="#-implementation-status--roadmap">Status</a> •
    <a href="#-build--local-setup">Build &amp; Test</a>
  </p>

</div>

---

## 📌 About the Project

**NIRAI** (*Networked Intelligent Rapid-response &amp; AI-driven Infrastructure*) is designed to shrink the critical time gap between a citizen raising a distress alert and first responders (or aerial "first-eyes") reaching the scene.

Traditional SOS applications route every alert through a centralized call center before dispatching patrol vehicles—creating delays in dense urban traffic or hard-to-reach areas. NIRAI augments existing Emergency Response Support Systems (such as Tamil Nadu's **Kavalan – SOS** / **SPMCR**) with three coordinated layers:

<table>
  <thead>
    <tr>
      <th align="left" width="28%">Layer</th>
      <th align="left" width="32%">Repository Module</th>
      <th align="left" width="40%">Purpose</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td><strong>1. Mobile Field Clients</strong></td>
      <td><code>android/app</code> &amp; <code>android/drone</code></td>
      <td>Civilian &amp; Police Kotlin/Compose app for SOS alerts and unit tracking, plus a carried-mode drone telemetry node app.</td>
    </tr>
    <tr>
      <td><strong>2. Command &amp; Control UI</strong></td>
      <td><code>dashboard/</code></td>
      <td>React + Leaflet operator console fusing live SOS alerts, nearby police units, drone telemetry, and human-in-the-loop dispatch controls.</td>
    </tr>
    <tr>
      <td><strong>3. Backend, Contracts &amp; Sim</strong></td>
      <td><code>services/core-api</code>, <code>backend/</code>, <code>packages/contract</code>, <code>adapters/sim-python</code></td>
      <td>Typed Core API with PostGIS spatial queries, Ed25519 command signing, MQTT drone ingestion, AsyncAPI contracts, and a Python simulator.</td>
    </tr>
  </tbody>
</table>

---

## ⚙️ How It Works

NIRAI operates as an event-driven, **human-in-the-loop** dispatch pipeline. No drone launch is ever authorized autonomously; every aerial dispatch requires explicit operator confirmation and cryptographic verification.

<h3>End-to-End Operational Flow</h3>

<table>
  <thead>
    <tr>
      <th align="center" width="8%">Step</th>
      <th align="left" width="24%">Phase</th>
      <th align="left" width="68%">Execution Details</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td align="center"><strong>1</strong></td>
      <td><strong>SOS Trigger &amp; Geofenced Proximity</strong></td>
      <td>A civilian triggers an SOS via <code>POST /v1/sos</code>. Instead of continuous background surveillance, the backend runs an event-triggered PostGIS radius query to identify opted-in nearby responders and on-duty police units.</td>
    </tr>
    <tr>
      <td align="center"><strong>2</strong></td>
      <td><strong>Case State Machine</strong></td>
      <td>The Core API creates a persistent case and tracks its lifecycle through strict state transitions: <code>raised → verifying → unit_assigned → drone_requested → drone_confirmed → airborne → on_scene → resolved</code>.</td>
    </tr>
    <tr>
      <td align="center"><strong>3</strong></td>
      <td><strong>Police Unit Tracking &amp; Assignment</strong></td>
      <td>On-duty officers stream periodic location heartbeats to <code>/v1/officers/*</code> and <code>/v1/geo/*</code>. The dashboard ranks nearby units so a control-room operator can assign a responder.</td>
    </tr>
    <tr>
      <td align="center"><strong>4</strong></td>
      <td><strong>Preflight &amp; Ed25519 Approval Gate</strong></td>
      <td>When a drone mission is requested (<code>/v1/missions</code>), the Core API runs preflight checks (geofence/airspace &amp; readiness) and requires a human operator to sign/confirm the dispatch using <strong>Ed25519</strong> approval keys (<code>approvalGate.ts</code>).</td>
    </tr>
    <tr>
      <td align="center"><strong>5</strong></td>
      <td><strong>MQTT Telemetry &amp; Drone Sim</strong></td>
      <td>Approved mission commands are published over <strong>Eclipse Mosquitto MQTT</strong>. In local/test environments, the Python reference adapter (<code>adapters/sim-python</code>) simulates flight telemetry and streams state updates back to <code>droneIngestor.ts</code>.</td>
    </tr>
    <tr>
      <td align="center"><strong>6</strong></td>
      <td><strong>Audit &amp; ERSS Integration Outbox</strong></td>
      <td>Every dispatch decision, role action, and state transition is recorded in <code>/v1/audit/*</code>, while external partner webhooks are queued and signed via <strong>HMAC</strong> (<code>outboxDispatcher.ts</code>).</td>
    </tr>
  </tbody>
</table>

---

## 🧰 Technology Stack

<table>
  <thead>
    <tr>
      <th align="left" width="22%">Component</th>
      <th align="left" width="48%">Technologies &amp; Libraries</th>
      <th align="left" width="30%">Key Responsibilities</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td><strong>Core API</strong><br><code>services/core-api</code></td>
      <td>Node.js, TypeScript 5.6, Express 4, Zod, PostgreSQL (<code>pg</code>) + PostGIS, <code>jsonwebtoken</code>, <code>mqtt</code>, <code>ws</code>, <code>helmet</code>, <code>ajv</code>, Vitest, Supertest</td>
      <td>RBAC &amp; JWT auth, case state machine, spatial queries, Ed25519 approval gate, HMAC outbox, MQTT telemetry ingestion.</td>
    </tr>
    <tr>
      <td><strong>Legacy API</strong><br><code>backend/</code></td>
      <td>Node.js (&ge;20), JavaScript (ESM), Express 4, <code>ws</code>, <code>firebase-admin</code>, <code>cors</code></td>
      <td>Original C&amp;C backend &amp; simulation engine; hardened locally with Firebase ID token verification and gated WebSockets.</td>
    </tr>
    <tr>
      <td><strong>C&amp;C Dashboard</strong><br><code>dashboard/</code></td>
      <td>React 18, TypeScript, Vite 5, Tailwind CSS 3.4, Leaflet / React-Leaflet, Lucide Icons, Firebase SDK 12</td>
      <td>Live tactical map, case queue, officer/drone status panels, operator login &amp; dispatch controls.</td>
    </tr>
    <tr>
      <td><strong>Android Apps</strong><br><code>android/app</code> &amp; <code>:drone</code></td>
      <td>Kotlin 1.9, Jetpack Compose (BOM 2024.02, Material 3), Coroutines, Android Location APIs, MQTT client, BouncyCastle, Gradle 8.2 (Compile SDK 34, Min SDK 24)</td>
      <td>Civilian SOS &amp; Police field app (<code>:app</code>) and carried-mode GPS telemetry node (<code>:drone</code>).</td>
    </tr>
    <tr>
      <td><strong>Contracts &amp; Sim</strong><br><code>packages/contract</code> &amp; <code>adapters/sim-python</code></td>
      <td>AsyncAPI, JSON Schema, custom codegen (TS / Kotlin / Python), Python, <code>pytest</code>, Ajv</td>
      <td>Single source of truth for drone command/telemetry schemas, conformance tests, and Python flight simulator.</td>
    </tr>
    <tr>
      <td><strong>Infrastructure</strong><br><code>infra/</code></td>
      <td>Docker Compose, Caddy 2.8, PostgreSQL 16 + PostGIS 3.4 (Alpine), Eclipse Mosquitto 2.0, MediaMTX 1.9.3, Render, Firebase Hosting</td>
      <td>Local reverse proxy, spatial persistence, MQTT broker, RTSP/WebRTC media server, and cloud staging targets.</td>
    </tr>
  </tbody>
</table>

---

## 🏗️ Exact System Design

### Current Local &amp; Migration Topology (`infra/docker-compose.yml` + `infra/caddy/Caddyfile`)

All client traffic enters through the **Caddy Reverse Proxy (`:8080`)**, which splits routes between the modular **Core API (`:4100`)** and the **Legacy Backend (`:4000`)** during the migration from the legacy prototype to the hardened Core API:

```mermaid
flowchart TB
    subgraph CLIENTS["Client Applications"]
        APP["Android :app (Civilian / Police)<br/>Kotlin + Jetpack Compose"]
        DRONE["Android :drone (Carried-Mode GPS)<br/>Kotlin + MQTT / HTTP"]
        DASH["C&C Dashboard<br/>React 18 + Vite + Leaflet"]
    end

    subgraph EDGE["Ingress &amp; Reverse Proxy"]
        CADDY["Caddy Gateway (:8080)<br/>Path-Based Route Splitting"]
    end

    subgraph COMPUTE["Application Services"]
        CORE["Core API (:4100)<br/>TypeScript + Express + Zod<br/>Auth | Cases | Geo | Missions | Audit"]
        LEGACY["Legacy Backend (:4000)<br/>Node.js + Express + Firebase Admin<br/>Media Frames &amp; Legacy WS Fallback"]
    end

    subgraph DATA_MSG["Persistence, Messaging &amp; Media"]
        PG[("PostgreSQL 16 + PostGIS 3.4 (:5432)<br/>Cases, Officers, Drones, Audit, Outbox")]
        MQTT["Eclipse Mosquitto 2.0 (:1883 / :9001)<br/>Drone Telemetry &amp; Command Topics"]
        MTX["MediaMTX 1.9.3 (:8554 / :8888 / :8889)<br/>RTSP / HLS / WebRTC (Configured)"]
    end

    subgraph SIM["Simulation &amp; Conformance"]
        PYSIM["Python Reference Adapter<br/>adapters/sim-python"]
    end

    APP --> CADDY
    DRONE --> CADDY
    DASH --> CADDY

    CADDY -->|"/health, /v1/auth/*, /v1/sos, /v1/cases/*,<br/>/v1/officers/*, /v1/geo/*, /v1/drones/*,<br/>/v1/missions/*, /v1/audit/*, /v1/integrations/*"| CORE
    CADDY -->|"/v1/cases/*/stream-frame,<br/>/v1/drones/telemetry, WS Fallback"| LEGACY

    CORE -->|"SQL / Spatial Queries"| PG
    CORE <-->|"Pub/Sub"| MQTT
    MQTT <-->|"Telemetry &amp; Commands"| PYSIM
    CORE -.->|"Target Media Plane (M5)"| MTX
```

<details>
<summary><strong>📂 Repository Structure &amp; Key Entrypoints</strong></summary>

```text
nirai-c2-system/
├── android/
│   ├── app/                  # Civilian & Police Kotlin/Compose application
│   ├── drone/                # Carried-mode GPS drone telemetry application
│   └── common/               # Shared Android networking, crypto & contract models
├── backend/                  # Legacy Express + WebSocket + Firebase Admin API
├── dashboard/                # React + TypeScript + Vite + Leaflet C&C dashboard
├── services/core-api/        # Modular TypeScript Core API (Auth, Cases, Geo, Missions, Audit)
├── packages/contract/        # AsyncAPI & JSON Schemas + TS/Kotlin/Python codegen
├── adapters/sim-python/      # Python reference drone simulator
├── infra/
│   ├── caddy/Caddyfile       # Reverse-proxy routing rules (:8080)
│   ├── mosquitto/            # MQTT broker config (:1883, :9001)
│   ├── mediamtx/             # MediaMTX RTSP/WebRTC config (:8554, :8888, :8889)
│   ├── postgres/init.sql     # PostGIS & uuid-ossp initialization
│   └── docker-compose.yml    # Full local multi-container stack
├── docs/                     # Architecture, OpenAPI, security threat model & specs
└── tests/conformance/        # Python pytest contract conformance suite
```

</details>

---

## 📈 Horizontal Scaling Plan

To scale NIRAI from a single-node Docker prototype to a **statewide, multi-district public-safety platform**, every stateful bottleneck (WebSockets, MQTT broker, PostGIS, and MediaMTX) is decoupled and partitioned by **`JURISDICTION`** (e.g., `tn-chennai`, `tn-madurai`, `tn-coimbatore`).

```mermaid
flowchart TB
    GLB["Global / Regional L7 Load Balancer (Anycast + TLS Termination)"]

    subgraph REGION_A["Regional Active-Active Cluster (e.g., Jurisdiction: tn-chennai)"]
        ING["Ingress Gateway Fleet (Caddy / Envoy)<br/>Rate Limiting &amp; JWT Edge Validation"]

        subgraph API_POOL["Stateless Core API &amp; WS Pods (HPA Autoscale)"]
            API1["Core API Pod 1"]
            API2["Core API Pod 2"]
            APIN["Core API Pod N"]
        end

        REDIS[("Redis Cluster<br/>WS Pub/Sub Fan-out &amp;<br/>Hot Geo-Sets (TTL)")]

        subgraph MQTT_CLUSTER["Clustered MQTT Brokers (EMQX / Bridged Mosquitto)"]
            MQ1["Broker Node 1"]
            MQ2["Broker Node 2"]
        end

        subgraph DB_TIER["Database Tier (Jurisdiction-Sharded)"]
            PG_PRI[("PostGIS Primary<br/>Writes: Cases, Missions, Audit")]
            PG_REP[("PostGIS Read Replicas<br/>Reads: Radius &amp; Analytics Queries")]
        end

        MEDIA_EDGE["MediaMTX Edge Cluster<br/>RTSP Ingest → WebRTC/HLS Fan-out"]
    end

    subgraph DISTRICT_EDGE["District Control Room Edge Fallback"]
        NUC["Local NUC / On-Prem Node<br/>Offline Alert + Local Drone Dispatch<br/>Async Sync on WAN Recovery"]
    end

    GLB --> ING
    ING --> API1 & API2 & APIN
    API1 & API2 & APIN <--> REDIS
    API1 & API2 & APIN -->|"Writes"| PG_PRI
    API1 & API2 & APIN -->|"Spatial Reads"| PG_REP
    PG_PRI -->|"Streaming Replication"| PG_REP
    API1 & API2 & APIN <-->|"Shared Subscriptions ($share/)"| MQTT_CLUSTER
    MEDIA_EDGE -.->|"Signed Stream URLs"| ING
    REGION_A <-.->|"WAN Sync / Failover"| DISTRICT_EDGE
```

<h3>Scaling Strategy by Tier</h3>

<table>
  <thead>
    <tr>
      <th align="left" width="20%">Tier</th>
      <th align="left" width="35%">Bottleneck in Single-Node Prototype</th>
      <th align="left" width="45%">Horizontal Scaling Mechanism</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td><strong>1. Ingress &amp; Gateway</strong></td>
      <td>Single Caddy container on <code>:8080</code></td>
      <td>Run stateless Caddy/Envoy replicas behind a cloud L7 Load Balancer with TLS termination, per-IP rate limiting on <code>/v1/sos</code>, and sticky/upgrade-aware routing for WebSockets.</td>
    </tr>
    <tr>
      <td><strong>2. Core API &amp; WebSockets</strong></td>
      <td>Single <code>core-api</code> process; in-memory WebSocket broadcast</td>
      <td>Deploy <code>core-api</code> as stateless containers with Horizontal Pod Autoscaling (CPU/RPS). Back WebSocket rooms with a <strong>Redis Pub/Sub</strong> adapter so any pod can push case/telemetry events to connected dashboards.</td>
    </tr>
    <tr>
      <td><strong>3. Spatial &amp; Officer Heartbeats</strong></td>
      <td>Every 10–15s officer GPS ping hits PostgreSQL directly</td>
      <td>Write high-frequency officer heartbeats to <strong>Redis Geo-Sets</strong> (<code>GEOADD</code> / <code>GEORADIUS</code> with short TTL) for sub-millisecond proximity lookups; asynchronously batch-flush breadcrumbs to <strong>PostgreSQL/PostGIS</strong> read/write-split clusters.</td>
    </tr>
    <tr>
      <td><strong>4. MQTT Telemetry Plane</strong></td>
      <td>Single Mosquitto instance; single consumer in <code>core-api</code></td>
      <td>Migrate to a clustered MQTT broker (e.g., <strong>EMQX</strong>) or jurisdiction-bridged Mosquitto nodes. Use <strong>MQTT v5 Shared Subscriptions</strong> (<code>$share/ingestors/nirai/v1/+/telemetry</code>) so multiple <code>core-api</code> pods load-balance telemetry ingestion without duplicate processing.</td>
    </tr>
    <tr>
      <td><strong>5. Database &amp; Sharding</strong></td>
      <td>Single Postgres/PostGIS container</td>
      <td>Partition/shard tables by <code>jurisdiction</code> and time-range (cases &amp; audit logs). Route heavy spatial queries and dashboard reads to <strong>PostGIS Read Replicas</strong>; keep writes on the primary with connection pooling (PgBouncer).</td>
    </tr>
    <tr>
      <td><strong>6. Video / Media Plane</strong></td>
      <td>Legacy frame-polling over HTTP/WS</td>
      <td>Offload live drone/mobile video to horizontally scaled <strong>MediaMTX</strong> edge nodes (RTSP ingest &rarr; WebRTC/HLS fan-out), keeping binary video traffic completely off the Core API event loop.</td>
    </tr>
    <tr>
      <td><strong>7. District Edge Fallback</strong></td>
      <td>Cloud-only dependency</td>
      <td>Deploy a lightweight local stack at district control rooms (NUC/on-prem server) capable of local SOS intake, officer dispatch, and VLOS drone control during WAN outages, syncing audit logs when connectivity returns.</td>
    </tr>
  </tbody>
</table>

---

## 📊 Implementation Status &amp; Roadmap

> **Checkpoint: 14 December 2026.** "Done" indicates implemented and locally verified; it does **not** imply a live production deployment.

<table>
  <thead>
    <tr>
      <th align="left" width="22%">Area</th>
      <th align="center" width="14%">Status</th>
      <th align="left" width="64%">Verified Details &amp; Remaining Gaps</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td><strong>Core API</strong></td>
      <td align="center">🟢 <strong>Implemented</strong></td>
      <td>TypeScript/Express modules for auth, roles, cases, officers, drones, missions, audit, and HMAC integrations; PostGIS migrations &amp; MQTT ingestor present. Typecheck + 17 tests pass locally.</td>
    </tr>
    <tr>
      <td><strong>Contracts &amp; Sim</strong></td>
      <td align="center">🟢 <strong>Implemented</strong></td>
      <td>AsyncAPI / JSON Schemas with generated TS, Kotlin, and Python models; Ed25519 approval signing; Python simulator &amp; 5 conformance tests pass; 23 contract tests pass.</td>
    </tr>
    <tr>
      <td><strong>Dashboard</strong></td>
      <td align="center">🟡 <strong>Partial</strong></td>
      <td>React/TypeScript/Vite build passes. Expects Core API operator-login route, while live Render currently hosts the legacy backend.</td>
    </tr>
    <tr>
      <td><strong>Android Apps</strong></td>
      <td align="center">🟡 <strong>Prototype</strong></td>
      <td>Debug APKs compile for <code>:app</code> and <code>:drone</code>. Civilian camera panel is an explicit placeholder; <code>:drone</code> reports carried-mode GPS only; still uses legacy OTP flow.</td>
    </tr>
    <tr>
      <td><strong>Legacy Backend</strong></td>
      <td align="center">🟡 <strong>Hardened Locally</strong></td>
      <td>Mock OTP disabled, Firebase token + role checks enforced, WS gated, 5 security tests pass in workspace — <strong>not yet pushed/deployed</strong> to Render's live <code>nirai-backend</code>.</td>
    </tr>
    <tr>
      <td><strong>Auth &amp; Production</strong></td>
      <td align="center">🔴 <strong>Pending</strong></td>
      <td>Unify identity authority (Core API JWT vs Firebase ID tokens), enforce <code>TOTP_ENABLED=true</code> with enrolled secrets, verify Firebase project target, and add WS auth to Core API.</td>
    </tr>
    <tr>
      <td><strong>Real Drone Ops</strong></td>
      <td align="center">🔴 <strong>Not Implemented</strong></td>
      <td>Hardware flight control, DGCA regulatory approvals, pilot certification, real-person media retention/privacy review, and MediaMTX transport remain open.</td>
    </tr>
  </tbody>
</table>

---

## 🛠️ Build &amp; Local Setup

### Prerequisites
- **Node.js** &ge; 20 &amp; npm
- **Docker &amp; Docker Compose** (for Postgres/PostGIS, Mosquitto, MediaMTX, Caddy)
- **Python 3.10+** &amp; `pytest` (for conformance tests &amp; simulator)
- **Java 17 &amp; Android SDK 34** (for Android builds)

### Run Local Stack (Docker Compose)

```powershell
cd infra
copy .env.example .env
docker compose up --build
```

Once running, Caddy exposes the unified gateway at `http://localhost:8080` (Core API at `:4100`, Legacy Backend at `:4000`, Mosquitto at `:1883`, MediaMTX at `:8554`).

### Run Verification Suites

```powershell
# 1. Core API (typecheck + unit/integration tests)
cd services/core-api
npm ci
npm run typecheck
npm test

# 2. Shared Contracts (schema codegen check + tests)
cd ../../packages/contract
npm ci
npm run generate:check
npm test

# 3. Dashboard (TypeScript + Vite production bundle)
cd ../../dashboard
npm ci
npm run build

# 4. Legacy Backend Security Tests
cd ../backend
npm ci
npm test

# 5. Android Debug APKs (:app and :drone)
cd ../android
.\gradlew.bat :app:assembleDebug :drone:assembleDebug

# 6. Python Conformance Suite
cd ..
python -m pytest tests/conformance -q
```
