import java.net.URI

// The native app, as far as it is built: its screens are :core's. It installs beside the released app under its own id, so that it
// can be tried on a phone or an emulator, and it never goes to Google Play; at the release it takes the released app's id
// (docs/android.md). Like :core it needs Node and `npm ci` in src/Gom.Web.
plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
}

val release: String = rootDir.resolve("../VERSION").readText().trim()

/** The server's address, from ~/.gradle/gradle.properties or -P, never from the repository; unset, a name that is never a real site. */
val baseUrl: String = providers.gradleProperty("gom.native.baseUrl").orNull?.trim()?.takeIf(String::isNotEmpty) ?: "https://gom.example"

android {
    namespace = "io.github.quaint666.gom.nativeapp"
    compileSdk { version = release(libs.versions.compileSdk.get().toInt()) { minorApiLevel = libs.versions.compileSdkMinor.get().toInt() } }

    defaultConfig {
        applicationId = "io.github.quaint666.gom.next"
        minSdk = libs.versions.minSdk.get().toInt()
        targetSdk = 36
        versionCode = 1
        versionName = release
        manifestPlaceholders["gomHost"] = runCatching { URI(baseUrl).host }.getOrNull() ?: "gom.example"
        buildConfigField("String", "BASE_URL", "\"" + baseUrl.replace("\\", "\\\\").replace("\"", "\\\"") + "\"")
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    lint {
        abortOnError = true
        warningsAsErrors = true
        checkDependencies = false
        disable += setOf("GradleDependency", "NewerVersionAvailable", "AndroidGradlePluginVersion", "OldTargetApi")
    }
}

kotlin {
    compilerOptions {
        allWarningsAsErrors = true
    }
}

dependencies {
    implementation(project(":core"))
    implementation(libs.androidx.activity)
    implementation(libs.androidx.activity.compose)
    implementation(platform(libs.compose.bom))
    implementation(libs.compose.foundation)
    implementation(libs.compose.ui)
}
