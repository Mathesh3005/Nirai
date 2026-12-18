plugins {
    id("com.android.application") version "8.2.2" apply false
    id("org.jetbrains.kotlin.android") version "1.9.22" apply false
    id("com.google.gms.google-services") version "4.5.0" apply false
}

tasks.register("buildAllAndroidApps") {
    group = "build"
    description = "Builds debug APKs for both Android applications (:app and :drone)."
    dependsOn(":app:assembleDebug", ":drone:assembleDebug")
}

tasks.register("buildAllAndroidAppsRelease") {
    group = "build"
    description = "Builds release APKs for both Android applications (:app and :drone)."
    dependsOn(":app:assembleRelease", ":drone:assembleRelease")
}
