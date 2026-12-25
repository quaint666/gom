// The native app's core: its requests to the server, its sealed sign-in and the carry-over from the web-view app. The released
// app does not use it yet (docs/android.md).
plugins {
    alias(libs.plugins.android.library)
}

android {
    namespace = "io.github.quaint666.gom.core"
    compileSdk { version = release(libs.versions.compileSdk.get().toInt()) { minorApiLevel = libs.versions.compileSdkMinor.get().toInt() } }

    defaultConfig {
        minSdk = libs.versions.minSdk.get().toInt()
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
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

    // An emulator Gradle makes and removes itself, for what only a phone has (Android Keystore, the web view's data):
    // `./gradlew :core:phoneDebugAndroidTest`.
    testOptions {
        managedDevices {
            localDevices {
                create("phone") {
                    device = "Pixel 2"
                    sdkVersion = 36
                    systemImageSource = "google_apis"
                    testedAbi = "x86_64"
                }
            }
        }
    }
}

kotlin {
    compilerOptions {
        allWarningsAsErrors = true
    }
}

dependencies {
    implementation(libs.okhttp)
    // Deleting all the web view's data after an upgrade from the web-view app.
    implementation(libs.androidx.webkit)

    testImplementation(libs.junit)
    // Android's own org.json is only a stub in local unit tests.
    testImplementation(libs.json)
    // A server on this machine, over https.
    testImplementation(libs.okhttp.mockwebserver)
    testImplementation(libs.okhttp.tls)

    androidTestImplementation(libs.junit)
    androidTestImplementation(libs.androidx.test.runner)
}
