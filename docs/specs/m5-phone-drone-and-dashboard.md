# Spec: M5 — Phone Drone App, MediaMTX Video Relay & Dashboard Migration

## Goal
Split the phone-drone functionality into its own Android application module (`android/drone/`) sharing generated contract types (`android/common/`), remove the `DRONE` role from `android/app/`, and migrate the React dashboard (`dashboard/`) onto `core-api` REST + `/v1/core/ws` WebSocket, TOTP operator login, MediaMTX WebRTC (WHEP) video playback, server-driven preflight/audit verification, and `VITE_DEMO=1` gating while deleting `firebase.ts`.

## Files Allowed to Change
- `docs/specs/m5-phone-drone-and-dashboard.md`
- `android/settings.gradle.kts`
- `android/common/**`
- `android/drone/**`
- `android/app/src/main/java/org/nirai/app/MainActivity.kt`
- `android/app/src/main/java/org/nirai/app/ui/screens/ProfileScreen.kt`
- `android/app/src/main/java/org/nirai/app/ui/screens/DroneHomeScreen.kt` (moved to `android/drone/`)
- `android/app/src/main/java/org/nirai/app/ui/components/CameraStreamView.kt` (moved to `android/drone/`)
- `dashboard/**`
- `infra/caddy/Caddyfile`

Do **not** modify `backend/`.

## Android Architecture (`android/common`, `android/drone`, `android/app`)
- `android/common/`: shared Kotlin library containing `DroneContract.kt` (copied/synced from `packages/contract/generated/kotlin/`) and Ed25519 approval signature verification (`DroneApprovalVerifier.kt` using BouncyCastle/Java Crypto compatible with API 24+).
- `android/drone/`: standalone **NIRAI Drone** application (`org.nirai.drone`):
  - **Enroll screen**: scans/pastes one-time enrollment token, generates Ed25519 keypair, calls `POST /v1/drones/enroll/complete`, stores `droneId`, `topicPrefix`, and Core's Ed25519 public key.
  - **Carried mode**: foreground service (`DroneTelemetryService`) reading `FusedLocationProviderClient` at 1 Hz, publishing contract `telemetry` (`position.source = "gps"`), computing bearing and distance to target, firing `arrived` when within 15 m, and guiding walk-back return.
  - **Video**: H.264 RTSP uplink descriptor (`video` contract message) pointing to MediaMTX (`rtsp://<host>:8554/<jurisdiction>/<drone_id>`).
  - **Fault test buttons**: Low Battery (`low_battery` event) and Link Lost (`link_lost` + `return_started` failsafe).
- `android/app/`: Civilian and Police roles only (`AppRole.CIVILIAN`, `AppRole.POLICE`).

## Dashboard Migration (`dashboard/`)
- Delete `dashboard/src/firebase.ts` and remove all Firestore SDK listeners/writes from `App.tsx`.
- Point `API_BASE` and `WS_URL` at Caddy/Core API (`:8080` / `/v1/core/ws`) with `Authorization: Bearer <token>`.
- Replace `DashboardAuthScreen.tsx` login with `POST /v1/auth/operator/login` (email, password, 6-digit TOTP).
- Add `WebRtcPlayer.tsx` (WHEP client against MediaMTX `:8889/<relay_path>/whep`) with fallback preview when no live stream is active.
- Show `positionSource` (`CARRIED GPS` vs `SIMULATED`) badge on drone fleet markers and HUD so walked paths are never mistaken for flight.
- Add "Verify Audit Chain" button in `AuditLogModal.tsx` calling `GET /v1/audit/verify`.
- Gate `SimulatorControls` and `clear-all` behind `import.meta.env.VITE_DEMO === '1'`.

## Failure Cases & Acceptance Criteria
1. `dashboard/` builds cleanly (`tsc && vite build`) with zero Firebase imports remaining.
2. `SimulatorControls` and `clear-all` are excluded when `VITE_DEMO !== '1'`.
3. `DroneApprovalVerifier` in `android/common/` rejects forged, expired, or mismatched-drone signatures.
4. `android/app/` contains no `AppRole.DRONE` or `DroneHomeScreen` references.
