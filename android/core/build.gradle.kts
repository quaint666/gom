// The native app's core: its sealed sign-in (its requests are :net's), the carry-over from the web-view app, what it reads of the
// server's answers and the update screen. The released app does not use it yet (docs/android.md). Its words and colours come from
// :shared, so building it needs Node and `npm ci` in src/Gom.Web. Its encrypted chats are :mls's, so it needs rustup and the NDK too.
plugins {
    alias(libs.plugins.android.library)
    alias(libs.plugins.kotlin.compose)
}

android {
    namespace = "io.github.quaint666.gom.core"
    compileSdk { version = release(libs.versions.compileSdk.get().toInt()) { minorApiLevel = libs.versions.compileSdkMinor.get().toInt() } }

    defaultConfig {
        minSdk = libs.versions.minSdk.get().toInt()
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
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

    // The server a test runs against, on this machine and on the emulator.
    sourceSets {
        getByName("test") { kotlin.directories.add("src/sharedTest/kotlin") }
        getByName("androidTest") { kotlin.directories.add("src/sharedTest/kotlin") }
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
    // The requests and the cookies, shared with the released app.
    api(project(":net"))
    implementation(libs.androidx.core)
    // Deleting all the web view's data after an upgrade from the web-view app.
    implementation(libs.androidx.webkit)
    // The words and colours, written from the pages' own.
    api(project(":shared"))
    // The keys of encrypted chats (OpenMLS, in Rust).
    implementation(project(":mls"))
    // As the call screens: Compose without Material, drawn in Gom's own look.
    implementation(platform(libs.compose.bom))
    implementation(libs.compose.foundation)
    implementation(libs.compose.ui)
    // Back closing what is on top.
    implementation(libs.androidx.activity.compose)

    testImplementation(libs.junit)
    // Android's own org.json is only a stub in local unit tests.
    testImplementation(libs.json)
    // A server on this machine, over https.
    testImplementation(libs.okhttp.mockwebserver)
    testImplementation(libs.okhttp.tls)

    androidTestImplementation(libs.junit)
    androidTestImplementation(libs.androidx.test.runner)
    androidTestImplementation(platform(libs.compose.bom))
    androidTestImplementation(libs.compose.ui.test)
    // The screens against a server on the phone itself.
    androidTestImplementation(libs.okhttp.mockwebserver)
    androidTestImplementation(libs.okhttp.tls)
    // The empty activity a screen is tested in.
    debugImplementation(platform(libs.compose.bom))
    debugImplementation(libs.compose.ui.test.manifest)
}
