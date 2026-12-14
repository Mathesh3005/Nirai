# NIRAI Privacy & Data Protection Note (DPDP Act 2023 Alignment)

> **Important:** Marked for formal legal review before any non-synthetic deployment.

## 1. Data Collected & Purpose Limitation
- **Civilian SOS:** Phone number, display name, GPS coordinates at SOS trigger, and optional incident media. Collected solely to verify and dispatch emergency assistance.
- **Police Field Units:** Duty status and periodic GPS heartbeats while `on_duty = true` for nearest-unit dispatch ETA calculation.
- **Drone / Carried Node Video:** Live situational stream via MediaMTX. Facial recognition and biometric matching are explicitly **out of scope**.

## 2. No Continuous Civilian Surveillance
- Civilian location is transmitted only when an explicit SOS is triggered (event-triggered, never background always-on tracking).
- `GET /v1/geo/nearby` returns `0` for civilian proximity counts until explicit opt-in consent management is enabled.

## 3. Retention & Access Auditing
- Planned retention window for transient location tracks and non-evidential media: **24 to 72 hours** (automated purge job to be configured per district policy).
- Every case state transition and evidence access is logged in the hash-chained `case_events` trail.

## 4. Pilot Data Rule
All development, conformance, and load testing in this repository uses **synthetic data only**.
