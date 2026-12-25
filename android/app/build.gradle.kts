plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "id.xeltrha.panel"
    compileSdk = 34

    defaultConfig {
        applicationId = "id.xeltrha.panel"
        minSdk = 24
        targetSdk = 34
        versionCode = 2
        versionName = "2.0.0"

        ndk {
            abiFilters += listOf("arm64-v8a", "x86_64")
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
            // Sign release builds with debug key when no custom keystore is configured so APK installs directly.
            signingConfig = signingConfigs.getByName("debug")
        }
        debug {
            isDebuggable = true
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    packaging {
        jniLibs {
            // CRITICAL: Extract libproot.so and libproot-loader.so to nativeLibraryDir so Android 10-16 allow exec().
            useLegacyPackaging = true
        }
    }

    androidResources {
        // Keep compressed archives untouched inside the APK for smaller size and fast streaming extraction.
        noCompress += listOf("bin", "tgz", "gz", "tar")
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.webkit:webkit:1.11.0")
}
