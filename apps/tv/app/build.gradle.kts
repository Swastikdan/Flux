import java.io.File

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.plugin.compose")
}

/** The ignored repository `.env` supplies the TMDB token, for TV metadata requests. */
fun rootEnv(key: String): String? {
    val file = File(rootDir, "../../.env").takeIf { it.isFile } ?: return null
    return file.readLines().firstNotNullOfOrNull { line ->
        Regex("""^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$""").find(line)
            ?.takeIf { it.groupValues[1] == key }
            ?.groupValues?.get(2)?.trim()?.trim('"', '\'')?.ifBlank { null }
    }
}

val tmdbToken = listOf("TMDB_TOKEN", "TMDB_ACCESS_TOKEN", "VITE_PUBLIC_TMDB_ACCESS_TOKEN")
    .firstNotNullOfOrNull { System.getenv(it)?.ifBlank { null } ?: rootEnv(it) } ?: ""
val previewKeystore = File(rootDir, "preview.keystore")

android {
    sourceSets.getByName("main").kotlin.srcDir("../../mobile/Modules/FluxVideo/android/src/main/java/com/margelo/nitro/app/fluxvideo/shared")
    namespace = "app.flux.tv"
    compileSdk {
        version = release(37) { minorApiLevel = 2 }
    }

    defaultConfig {
        applicationId = "app.flux.tv"
        minSdk = 24
        targetSdk = 36
        // Release builds set both; the in-app updater compares versionCode.
        versionCode = System.getenv("FLUX_TV_VERSION_CODE")?.toIntOrNull() ?: 1
        versionName = System.getenv("FLUX_TV_VERSION") ?: "0.1.0"
        buildConfigField("String", "TMDB_TOKEN", "\"${tmdbToken.replace("\"", "")}\"")
    }

    signingConfigs {
        // Stable sideload identity for TV updates.
        create("preview") {
            storeFile = previewKeystore
            storePassword = "android"
            keyAlias = "androiddebugkey"
            keyPassword = "android"
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            if (previewKeystore.isFile) signingConfig = signingConfigs.getByName("preview")
        }
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    packaging {
        resources.excludes += setOf("/META-INF/{AL2.0,LGPL2.1}", "DebugProbesKt.bin", "kotlin-tooling-metadata.json")
    }
}

dependencies {
    val composeBom = platform("androidx.compose:compose-bom:2026.11.01")
    implementation(composeBom)
    implementation("androidx.compose.foundation:foundation")
    implementation("androidx.compose.ui:ui")
    implementation("androidx.tv:tv-material:1.1.0")
    implementation("androidx.activity:activity-compose:1.13.0")

    implementation("androidx.media3:media3-exoplayer:1.11.1")
    implementation("androidx.media3:media3-ui:1.11.1")
    implementation("androidx.media3:media3-datasource-okhttp:1.11.1")

    implementation("com.squareup.okhttp3:okhttp:5.5.1")
    implementation("io.coil-kt:coil-compose:2.7.0")

    testImplementation("junit:junit:4.13.2")
}
