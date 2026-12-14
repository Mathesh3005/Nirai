# Render API authentication hardening

## Goal
Make the legacy Express API fail closed in production: accept only Firebase ID tokens verified by Firebase Admin, derive roles only from signed token claims, disable the mock OTP exchange, and restrict sensitive routes by role. Preserve unauthenticated `/` and `/health` only.

## Files allowed
- `backend/server.js`
- `backend/firebaseAdmin.js`
- `backend/package.json`
- `render.yaml`
- this specification

## Failure cases
- Missing, malformed, expired, or unverifiable bearer token returns 401.
- Missing/unsupported role or insufficient privilege returns 403.
- The mock OTP endpoints return 503 and never mint tokens.
- No public route may mutate case/officer/drone state.
- Render must bind to the platform-provided `PORT`.

## Boundaries
This slice does not implement an SMS provider, Firebase client login, or signed drone command approval. Those remain blocked pending a separate reviewed slice. In particular, successful auth hardening is not evidence of flight readiness.
