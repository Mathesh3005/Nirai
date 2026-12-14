# NIRAI STRIDE Threat Model & OWASP Checklist

**Status:** Baseline v1.0 (M7 Evidence Pack)

## 1. STRIDE Threat Matrix

| Threat | Target / Flow | Control Implemented | Verification |
|---|---|---|---|
| **Spoofing** | Police role self-assignment on mobile OTP login | `/v1/auth/otp/verify` ignores client `role`; only `admin` via `/v1/admin/users/grant-role` elevates roles | `m2-identity-cases.test.ts` |
| **Spoofing** | Forged operator dashboard login | `/v1/auth/operator/login` requires scrypt password + RFC 6238 6-digit TOTP; no hardcoded client credentials | `m2-identity-cases.test.ts`, `DashboardAuthScreen.tsx` |
| **Tampering** | Compromised MQTT broker or server injecting drone `cmd` | Core signs `cmd` with Ed25519 (60s TTL); drone adapter verifies signature & expiry against enrollment public key | `m4-missions-gate.test.ts`, `tests/conformance/test_conformance.py` |
| **Tampering** | Altering historical `case_events` / audit trail | `case_events` is SHA-256 hash-chained (`prev_hash -> entry_hash`); `GET /v1/audit/verify` detects any row modification | `m2-identity-cases.test.ts`, `AuditLogModal.tsx` |
| **Repudiation** | Disputed drone dispatch or red-zone launch | `approvals` stores `operator_id` from JWT, `airspace_weather_hash`, timestamp, and signature; yellow zones require 2 distinct operators | `m4-missions-gate.test.ts` |
| **Information Disclosure** | Direct Firestore reads/writes or cross-civilian case snooping | `firestore.rules` set to `allow read, write: if false`; `GET /v1/cases/:id` restricts civilians to their own cases | `firestore.rules`, `m2-identity-cases.test.ts` |
| **Denial of Service** | Duplicate SOS retries or broker reconnect storms | UUID `idempotencyKey` on `/v1/sos` and `/v1/integrations/:source/alerts`; `command_id` deduplication in adapter | `m2-identity-cases.test.ts`, `m6-integrations.test.ts`, `test_conformance.py` |
| **Elevation of Privilege** | Unauthenticated `clear-all`, `ground-all`, or `dispatch-drone` | Every `core-api` route enforces JWT + `requireRole(...)`; simulator/erase UI gated behind `VITE_DEMO=1` | `core-api.test.ts`, `m4-missions-gate.test.ts` (1,000-cmd fuzz) |

## 2. OWASP ASVS / MASVS Baseline Checks

- **ASVS V2 / V4 (Auth & Access Control):** Server-side JWT + TOTP for operators; deny-by-default RBAC (`401`/`403`).
- **ASVS V5 (Validation):** Zod schemas on all `core-api` HTTP payloads; AJV JSON Schema validation on all MQTT contract messages.
- **ASVS V13 (API & Webhooks):** HMAC-SHA256 signature + 5-minute replay window on `/v1/integrations/:source/alerts`.
- **MASVS-STORAGE / NETWORK:** `allowBackup="false"` in `android/drone/`; no embedded Firebase API keys in `NiraiApi.kt` or `dashboard/`.
