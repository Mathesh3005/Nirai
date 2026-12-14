# Android debug build readiness

## Goal
Make the Civilian/Police and Drone Android debug APKs compile with the checked-in Android Gradle Plugin, while clearly marking the not-yet-implemented camera stream UI.

## Files allowed
- `android/gradle/wrapper/gradle-wrapper.properties`
- `android/drone/build.gradle.kts`
- `android/app/src/main/java/org/nirai/app/ui/components/CameraStreamView.kt`
- this specification

## Failure cases
- The wrapper/AGP version mismatch must not block Kotlin compilation.
- The civilian screen must not falsely indicate that live camera footage is active.

## Limits
This slice produces debug APKs only; it does not provide a production signing key, authenticated camera transport, Firebase sign-in, or proof of real drone/flight capability.
