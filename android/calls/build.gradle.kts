// The calls: the service that keeps one going and rings, the call screen, and the protocol (docs/voice-calls.md). Moved out of the
// released web-view app, so that it and the native app are built on the same code; it needs no Node. Each app gives it its requests
// (`CallService.http`), and opening a chat goes as a tapped notification does (`Notices.host`).
plugins {
    alias(libs.plugins.android.library)
    alias(libs.plugins.kotlin.compose)
}

android {
    namespace = "io.github.quaint666.gom.calls"
    compileSdk { version = release(libs.versions.compileSdk.get().toInt()) { minorApiLevel = libs.versions.compileSdkMinor.get().toInt() } }

    defaultConfig {
        minSdk = libs.versions.minSdk.get().toInt()
        consumerProguardFiles("consumer-rules.pro")
    }

    buildFeatures {
        compose = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    lint {
        abortOnError = true
        warningsAsErrors = true
        disable += setOf("GradleDependency", "NewerVersionAvailable", "AndroidGradlePluginVersion")
    }

    testOptions {
        unitTests.isReturnDefaultValues = true
    }
}

kotlin {
    compilerOptions {
        allWarningsAsErrors = true
    }
}

dependencies {
    api(project(":net"))
    // The missed-call notification, the status bar icon, and where "the chat" opens.
    api(project(":notices"))
    implementation(project(":shared"))
    // Android's call system, the service that keeps a call going.
    api(libs.androidx.core.telecom)
    api(libs.androidx.lifecycle.service)
    api(libs.kotlinx.coroutines.android)
    implementation(libs.androidx.activity)
    implementation(libs.androidx.core)
    implementation(libs.okhttp)
    implementation(libs.webrtc)
    // The call screens: Compose without Material, drawn in Gom's own look.
    implementation(platform(libs.compose.bom))
    implementation(libs.compose.foundation)
    implementation(libs.compose.ui)
    implementation(libs.androidx.activity.compose)
    // Previews of the call screens (src/debug, `android preview render`), in debug builds only.
    debugImplementation(libs.compose.ui.tooling)
    debugImplementation(libs.compose.ui.tooling.preview)

    testImplementation(libs.junit)
    // Android's own org.json is only a stub in local unit tests.
    testImplementation(libs.json)
    testImplementation(libs.kotlinx.coroutines.test)
    testImplementation(libs.okhttp.mockwebserver)
    testImplementation(libs.okhttp.tls)
}
