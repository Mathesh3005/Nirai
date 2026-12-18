# Local Android SOS Location Routing

## Goal

Ensure Android Studio debug builds submit SOS reports to the local Docker Core API, so the admin dashboard displays the same GPS coordinates the Android app submitted. Release builds continue to use the configured production API.

## Files

- `android/app/build.gradle.kts`
- `docs/specs/local-android-sos-location.md`

## Contract changes

None. SOS continues to send `{ lat, lng }` in WGS-84 decimal degrees.

## Expected behavior and failure cases

- Debug emulator builds default to `http://10.0.2.2:4100` (host machine's local API).
- Debug builds use the local Core API's development OTP endpoints because Firebase phone SMS may not be enabled; the debug OTP is not available in release builds.
- Release builds default to the production API URL.
- `NIRAI_API_BASE_URL` or Gradle property `niraiApiBaseUrl` overrides either default, including for physical devices on the same LAN.
- Android sends only a fresh, accurate GPS fix; it must not silently substitute a hard-coded location.
- Emulator test location itself must be set in Android Studio's Emulator Extended Controls > Location or via `adb emu geo fix <longitude> <latitude>`. `10.0.2.2` changes the API destination, not the device's GPS coordinates.
- Emulator test location itself must be set in Android Studio's Emulator Extended Controls > Location. `10.0.2.2` changes the API destination, not the device's GPS coordinates.

## Verification

Build `:app:assembleDebug`, inspect generated debug `BuildConfig` for `http://10.0.2.2:4100`, and exercise SOS with a known emulator location. Verify the resulting PostgreSQL `cases.trigger_location` equals the submitted latitude/longitude and the dashboard's selected marker uses that case location.
