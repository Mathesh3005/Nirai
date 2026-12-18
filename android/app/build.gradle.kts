plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("com.google.gms.google-services")
}

// Android Studio's emulator reaches the host machine through 10.0.2.2. Keep
// debug builds on the local Docker API by default; release builds remain cloud
// configured. A physical phone can override this with NIRAI_API_BASE_URL or
// -PniraiApiBaseUrl=http://<computer-LAN-IP>:4100.
val niraiApiBaseUrlOverride = System.getenv("NIRAI_API_BASE_URL")
    ?: (project.findProperty("niraiApiBaseUrl") as String?)
val localEmulatorApiUrl = "http://10.0.2.2:4100"
val productionApiUrl = "https://nirai-core-api.onrender.com"

fun String.asBuildConfigString(): String = "\"${replace("\\", "\\\\").replace("\"", "\\\"")}\""

val releaseKeystore = rootProject.file("nirai-release.keystore")
val releaseStorePassword = System.getenv("NIRAI_KEYSTORE_PASS")
val releaseKeyAlias = System.getenv("NIRAI_KEY_ALIAS")
val releaseKeyPassword = System.getenv("NIRAI_KEY_PASS")
val releaseSigningReady = releaseKeystore.exists() &&
    !releaseStorePassword.isNullOrBlank() &&
    !releaseKeyAlias.isNullOrBlank() &&
    !releaseKeyPassword.isNullOrBlank()

android {
    namespace = "org.nirai.app"
    compileSdk = 34

    defaultConfig {
        applicationId = "org.nirai.app"
        minSdk = 24
        targetSdk = 34
        versionCode = 1
        versionName = "1.0"
        buildConfigField("String", "NIRAI_API_BASE_URL", (niraiApiBaseUrlOverride ?: productionApiUrl).asBuildConfigString())
        buildConfigField("boolean", "NIRAI_LOCAL_DEV_AUTH", "false")

        vectorDrawables {
            useSupportLibrary = true
        }
    }

    signingConfigs {
        if (releaseSigningReady) {
            create("release") {
                storeFile = releaseKeystore
                storePassword = releaseStorePassword!!
                keyAlias = releaseKeyAlias!!
                keyPassword = releaseKeyPassword!!
            }
        }
    }

    buildTypes {
        debug {
            buildConfigField("String", "NIRAI_API_BASE_URL", (niraiApiBaseUrlOverride ?: localEmulatorApiUrl).asBuildConfigString())
            buildConfigField("boolean", "NIRAI_LOCAL_DEV_AUTH", "true")
        }
        release {
            buildConfigField("String", "NIRAI_API_BASE_URL", (niraiApiBaseUrlOverride ?: productionApiUrl).asBuildConfigString())
            buildConfigField("boolean", "NIRAI_LOCAL_DEV_AUTH", "false")
            if (releaseSigningReady) signingConfig = signingConfigs.getByName("release")
            isMinifyEnabled = false
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
    buildFeatures {
        compose = true
        buildConfig = true
    }
    composeOptions {
        kotlinCompilerExtensionVersion = "1.5.8"
    }
    packaging {
        resources {
            excludes += "/META-INF/{AL2.0,LGPL2.1}"
        }
    }
}

dependencies {
    // Keep Firebase Auth compatible with this project's Kotlin 1.9 / Compose compiler 1.5 toolchain.
    implementation(platform("com.google.firebase:firebase-bom:33.7.0"))
    implementation("com.google.firebase:firebase-auth")
    implementation("androidx.core:core-ktx:1.12.0")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.7.0")
    implementation("androidx.activity:activity-compose:1.8.2")
    implementation(platform("androidx.compose:compose-bom:2024.02.00"))
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.ui:ui-graphics")
    implementation("androidx.compose.ui:ui-tooling-preview")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.material:material-icons-extended")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.7.3")
}
