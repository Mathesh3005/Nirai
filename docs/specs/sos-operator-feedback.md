# SOS Operator Feedback

## Goal

Make operator Verify, Cancel, and approved drone dispatch actions authoritative in the Core API and visible to the reporting Android app. For now, use in-app status only; there is no SMS provider configured.

## Files

- `android/app/src/main/java/org/nirai/app/network/NiraiApi.kt`
- `android/app/src/main/java/org/nirai/app/ui/screens/CivilianHomeScreen.kt`
- `dashboard/src/App.tsx`

## Contract

No message schema change. The app continues polling its own case endpoint; roles/ownership remain enforced by the API. Drone launch remains subject to the existing signed approval gate and transitions to `airborne` only after approval.

## Expected behavior

- Dashboard actions only reflect server-confirmed responses; errors remain visible and do not hide or falsely update cases.
- Verify moves the case to `verifying`; app explains control-room verification is underway.
- Operator cancel moves the case to `false_alarm`; app presents a persistent cancellation message rather than silently clearing the incident state.
- `drone_requested` is shown as pending/under review, not as an airborne drone. The app says the drone is on its way only when API status is `airborne` after the gate.
- No SMS is sent or claimed sent until an SMS provider is configured.
- Local dashboard mock-dispatch feedback is stored separately from the real case state, available only when the Core API runs in development, and polled by the reporting app. It must be labeled simulation-only and never produce an aircraft command or claim the real case is airborne.

## Verification

- Existing Core API transition/RBAC/approval tests continue passing.
- Build the Android debug app.
- Build the dashboard TypeScript bundle.
- End-to-end: raise SOS, verify and cancel in dashboard, confirm app status; re-raise, complete assignment + approved dispatch, confirm app shows airborne only after the case API reports it.
- Confirm no SMS is sent or claimed sent.
