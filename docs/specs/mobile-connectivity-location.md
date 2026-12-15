# Mobile connectivity, identity, and dashboard location

## Goal
Make installed Android clients use a configured HTTPS Core API rather than emulator-only networking, replace mock OTP with Firebase Phone Auth and server-issued API sessions, keep the dashboard map in its configured operational jurisdiction, and remove manual API URL entry from the carried-drone UI.

## Files allowed
- `android/**` app Gradle, app auth/API, drone setup, manifests, resources
- `services/core-api/src/**`, `services/core-api/test/**`, package manifests/locks
- `dashboard/src/**`
- this spec

## Invariants
- Verify Firebase ID tokens server-side; never accept a client-supplied role. Resolve existing roles from Core API storage and assign only the default civilian role to new phone accounts.
- Do not return static/dev OTPs from production.
- Do not treat a VM browser geolocation outside the configured Chennai jurisdiction as the operational dashboard/map location.
- Drone API endpoint is build-configured and pairing credentials are never typed into an API URL field.

## Failure cases
Handle unreachable API, Firebase verification failure, invalid/expired SMS code, missing app configuration, outside-jurisdiction geolocation, and missing drone pairing as distinct states.

## Verification
Core API auth tests, dashboard production build, both Android debug builds, and inspect Render/Firebase state. Do not claim live login until the Core API is deployed with persistent PostGIS and Firebase Phone provider is enabled.
