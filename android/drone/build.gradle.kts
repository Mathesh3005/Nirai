plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

val niraiApiBaseUrl = (System.getenv("NIRAI_API_BASE_URL") ?: "https://nirai-core-api.onrender.com")
    .trimEnd('/')

val releaseKeystore = rootProject.file("nirai-release.keystore")
val releaseStorePassword = System.getenv("NIRAI_KEYSTORE_PASS")
val releaseKeyAlias = System.getenv("NIRAI_KEY_ALIAS")
val releaseKeyPassword = System.getenv("NIRAI_KEY_PASS")
val releaseSigningReady = releaseKeystore.exists() &&
    !releaseStorePassword.isNullOrBlank() &&
    !releaseKeyAlias.isNullOrBlank() &&
    !releaseKeyPassword.isNullOrBlank()

android {
    namespace = "org.nirai.drone"
    compileSdk = 34

    defaultConfig {
        applicationId = "org.nirai.drone"
        minSdk = 24
        targetSdk = 34
        versionCode = 1
        versionName = "1.0"
        buildConfigField("String", "NIRAI_API_BASE_URL", "\"${niraiApiBaseUrl.replace("\\", "\\\\").replace("\"", "\\\"")}\"")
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
        release {
            if (releaseSigningReady) signingConfig = signingConfigs.getByName("release")
            isMinifyEnabled = false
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
            excludes += "/META-INF/{AL2.0,LGPL2.1,INDEX.LIST,io.netty.versions.properties}"
        }
    }
}

dependencies {
    implementation(project(":common"))
    implementation("androidx.core:core-ktx:1.12.0")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.7.0")
    implementation("androidx.activity:activity-compose:1.8.2")
    implementation(platform("androidx.compose:compose-bom:2024.02.00"))
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.material:material-icons-extended")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.7.3")
    implementation("com.google.android.gms:play-services-location:21.2.0")
    implementation("com.hivemq:hivemq-mqtt-client:1.3.3")
    implementation("org.bouncycastle:bcprov-jdk15to18:1.78.1")
}
