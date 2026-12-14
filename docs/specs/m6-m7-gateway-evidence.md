# Spec: M6 & M7 — Integration Gateway, OpenAPI, Mock Partner & Evidence Pack

## Goal
Add an authenticated partner integration gateway (`POST /v1/integrations/:source/alerts` with HMAC-SHA256 signature and 5-minute replay window, transactional outbox delivery + SSE event stream), publish the OpenAPI 3.0 contract and a mock partner harness, and assemble the reproducible M7 Evidence Pack (STRIDE threat model, DPDP Act 2023 privacy note, k6 load test script, and clean-clone reproduction guide).

## Files Allowed to Change
- `docs/specs/m6-m7-gateway-evidence.md`
- `docs/openapi/integrations-v1.yaml`
- `docs/security/threat-model-stride.md`
- `docs/security/privacy-dpdp-note.md`
- `docs/evidence/README.md`
- `services/core-api/**`
- `tools/mock-partner/**`
- `tests/load/**`
- `infra/caddy/Caddyfile`
- `.github/workflows/ci.yml`

Do **not** modify `backend/`, `dashboard/`, or `android/`.

## Inbound & Outbound Integration Contract
- `POST /v1/integrations/:source/alerts`:
  - Headers: `X-Nirai-Timestamp` (Unix seconds), `X-Nirai-Signature` (`sha256=<hmac-sha256(secret, "${timestamp}.${rawBody}")>`).
  - Rejects missing/invalid signature (`401`) and timestamps older than 300s (`401`).
  - Idempotency key: `ext:${source}:${alertId}` — duplicate retries return `200` with the existing case.
- `GET /v1/integrations/events/stream` (`operator` | `supervisor` | `admin`):
  - Server-Sent Events (SSE) stream emitting outbound case/mission status changes.
- `OutboxDispatcher` (`services/core-api/src/integrations/outboxDispatcher.ts`):
  - Delivers outbox events to registered webhook URLs with HMAC-SHA256 signatures and bounded retries.

## Failure Cases & Acceptance Criteria
1. Requests to `/v1/integrations/:source/alerts` with expired timestamps (> 5 minutes) or tampered bodies/signatures return `401`.
2. Duplicate `alertId` retries return `200` with `idempotentReplay: true` and do not create a second case.
3. Outbound webhook payloads are signed with HMAC-SHA256 and retried on transient failures.
4. All M1–M6 test suites (`packages/contract`, `services/core-api`, `tests/conformance`) pass from a clean run.
