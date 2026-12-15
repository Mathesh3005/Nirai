# Android branding asset integration

## Goal
Use the supplied NIRAI primary logo consistently in both Android applications, including launcher icons and visible app branding.

## Files allowed
- `android/app/src/main/AndroidManifest.xml`, `android/app/src/main/res/**`, `android/app/src/main/java/org/nirai/app/ui/screens/AuthScreen.kt`
- `android/drone/src/main/AndroidManifest.xml`, `android/drone/src/main/res/**`, `android/drone/src/main/java/org/nirai/drone/DroneMainActivity.kt`
- `android/branding/**`

## Contract
No API or message contract changes.

## Verification
Both Android debug applications must assemble successfully. Launcher assets use a standalone monogram on a light background; in-app marks use the full supplied logo lockup.
