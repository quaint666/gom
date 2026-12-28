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

/** A Firebase value from the same place, or empty: a build without all four has notifications off. Never from the repository. */
fun firebase(name: String): String = providers.gradleProperty("gom.native.firebase.$name").orNull?.trim().orEmpty()
    .replace("\\", "\\\\").replace("\"", "\\\"")

/**
 * Only to rehearse the upgrade from the web-view app on a test phone (docs/android.md): another id and version code, so that a
 * build installs over a released-app build signed with the same key. Unset, as in every other build, nothing changes.
 */
val rehearsalId: String? = providers.gradleProperty("gom.native.rehearsal.applicationId").orNull
val rehearsalCode: Int? = providers.gradleProperty("gom.native.rehearsal.versionCode").orNull?.toInt()

android {
    namespace = "io.github.quaint666.gom.nativeapp"
    compileSdk { version = release(libs.versions.compileSdk.get().toInt()) { minorApiLevel = libs.versions.compileSdkMinor.get().toInt() } }

    defaultConfig {
        applicationId = rehearsalId ?: "io.github.quaint666.gom.next"
        minSdk = libs.versions.minSdk.get().toInt()
        targetSdk = 36
        versionCode = rehearsalCode ?: 1
        versionName = release
        manifestPlaceholders["gomHost"] = runCatching { URI(baseUrl).host }.getOrNull() ?: "gom.example"
        resValue("string", "asset_statements", "[{\\\"include\\\": \\\"${baseUrl.trimEnd('/')}/.well-known/assetlinks.json\\\"}]")
        buildConfigField("String", "BASE_URL", "\"" + baseUrl.replace("\\", "\\\\").replace("\"", "\\\"") + "\"")
        buildConfigField("String", "FIREBASE_PROJECT_ID", "\"${firebase("projectId")}\"")
        buildConfigField("String", "FIREBASE_APP_ID", "\"${firebase("appId")}\"")
        buildConfigField("String", "FIREBASE_API_KEY", "\"${firebase("apiKey")}\"")
        buildConfigField("String", "FIREBASE_SENDER_ID", "\"${firebase("senderId")}\"")
    }

    // Libraries bring native code for more kinds of processor than are needed: both builds keep the phones' two ARM ones
    // (PLT-50) and x86_64, for Chromebooks and the emulator.
    buildTypes {
        debug {
            ndk { abiFilters += listOf("arm64-v8a", "armeabi-v7a", "x86_64") }
        }
        // Shrunk by R8 as the released app's is, with its rules (docs/android.md).
        release {
            ndk { abiFilters += listOf("arm64-v8a", "armeabi-v7a", "x86_64") }
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "../app/proguard-rules.pro")
        }
    }

    buildFeatures {
        compose = true
        buildConfig = true
        resValues = true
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
    implementation(project(":notices"))
    // Calls, the same as the released app's.
    implementation(project(":calls"))
    // The colour of the notification's icon.
    implementation(project(":shared"))
    implementation(libs.androidx.core)
    implementation(platform(libs.firebase.bom))
    implementation(libs.firebase.messaging)
    // Firebase brings an old androidx.fragment, which lint refuses beside the screens' permission question.
    constraints { implementation(libs.androidx.fragment) }
    implementation(libs.androidx.activity)
    implementation(libs.androidx.activity.compose)
    implementation(platform(libs.compose.bom))
    implementation(libs.compose.foundation)
    implementation(libs.compose.ui)
}
