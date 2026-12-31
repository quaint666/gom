import com.github.triplet.gradle.androidpublisher.ReleaseStatus
import java.net.URI

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.play.publisher)
    alias(libs.plugins.baselineprofile)
}

/** A build setting from ~/.gradle/gradle.properties or -P: the server's address and the Firebase values never live in the repository. */
fun setting(name: String): String = providers.gradleProperty(name).orNull?.trim().orEmpty()

/** The release this code is: the repository's VERSION file, the same number the server shows (docs/releases.md). */
val release: String = rootDir.resolve("../VERSION").readText().trim().also {
    require(Regex("""^\d+\.\d+\.\d+$""").matches(it)) { "VERSION must hold one release number, like 1.2.3" }
}

/** Google Play's versionCode, from the same number: 1.2.3 is 10203, so every release is higher than the one before it. */
val releaseCode: Int = release.split('.').map(String::toInt).let { (major, minor, patch) ->
    require(minor < 100 && patch < 100) { "VERSION's second and third numbers must stay below 100 for Play's versionCode" }
    major * 10_000 + minor * 100 + patch
}

/** Play's upload key (Google keeps the app's own signing key): from the build machine's Gradle properties, never this repository. */
val upload: Map<String, String> =
    listOf("storeFile", "storePassword", "keyAlias", "keyPassword").associateWith { setting("gom.upload.$it") }

/** The host of a server's address, for the manifest's invite-link filter; a build with no address set gets a name that is never a real site. */
fun hostOf(address: String): String = runCatching { URI(address).host }.getOrNull().orEmpty().ifEmpty { "gom.invalid" }

/** A Java string literal for BuildConfig. */
fun literal(value: String): String = "\"" + value.replace("\\", "\\\\").replace("\"", "\\\"") + "\""

// The app around :core's screens. Like :core it needs Node and `npm ci` in src/Gom.Web, Rust and the NDK (docs/android.md).
android {
    // The code's package. What Play and the phone know the app by is applicationId below.
    namespace = "io.github.quaint666.gom.nativeapp"
    // targetSdk, not this, decides how the app behaves.
    compileSdk { version = release(libs.versions.compileSdk.get().toInt()) { minorApiLevel = libs.versions.compileSdkMinor.get().toInt() } }

    defaultConfig {
        applicationId = "io.github.quaint666.gom"
        minSdk = libs.versions.minSdk.get().toInt()
        // What Google Play requires since 31 August 2026; 37 waits until Play asks for it (docs/decisions.md).
        targetSdk = 36
        versionCode = releaseCode
        versionName = release
    }

    buildFeatures {
        compose = true
        buildConfig = true
        resValues = true
    }

    // One flavour per server: staging installs beside the real one. Each reads its own settings (docs/android.md).
    flavorDimensions += "server"
    productFlavors {
        create("prod") {
            dimension = "server"
            resValue("string", "app_name", "Gom")
        }
        create("staging") {
            dimension = "server"
            applicationIdSuffix = ".staging"
            resValue("string", "app_name", "Gom staging")
        }
    }
    productFlavors.configureEach {
        val prefix = "gom.$name."
        val address = setting(prefix + "baseUrl")
        buildConfigField("String", "BASE_URL", literal(address.ifEmpty { "https://gom.invalid" }))
        manifestPlaceholders["gomHost"] = hostOf(address)
        resValue("string", "asset_statements", "[{\\\"include\\\": \\\"${address.trimEnd('/')}/.well-known/assetlinks.json\\\"}]")
        buildConfigField("String", "FIREBASE_PROJECT_ID", literal(setting(prefix + "firebase.projectId")))
        buildConfigField("String", "FIREBASE_APP_ID", literal(setting(prefix + "firebase.appId")))
        buildConfigField("String", "FIREBASE_API_KEY", literal(setting(prefix + "firebase.apiKey")))
        buildConfigField("String", "FIREBASE_SENDER_ID", literal(setting(prefix + "firebase.senderId")))
    }

    signingConfigs {
        create("upload") {
            if (upload.values.all(String::isNotEmpty)) {
                storeFile = file(upload.getValue("storeFile"))
                storePassword = upload.getValue("storePassword")
                keyAlias = upload.getValue("keyAlias")
                keyPassword = upload.getValue("keyPassword")
            }
        }
    }

    // Libraries bring native code for more kinds of processor than are needed: both builds keep the phones' two ARM ones
    // (PLT-50) and x86_64, for Chromebooks and the emulator.
    buildTypes {
        debug {
            ndk { abiFilters += listOf("arm64-v8a", "armeabi-v7a", "x86_64") }
        }
        // A release goes to Google Play, signed with the upload key (checkUploadKey below). R8 shrinks, optimises and renames it, as
        // Play asks of apps from February 2027; what native code finds by name is kept (proguard-rules.pro).
        release {
            signingConfig = signingConfigs.getByName("upload")
            ndk { abiFilters += listOf("arm64-v8a", "armeabi-v7a", "x86_64") }
            isMinifyEnabled = true
            isShrinkResources = true   // lint asks for the two together
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
        }
    }
    // The builds the Baseline Profile is written from and timed on: never published, so signed with the debug key.
    buildTypes.configureEach {
        if (name.startsWith("nonMinified") || name.startsWith("benchmark")) signingConfig = signingConfigs.getByName("debug")
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    lint {
        abortOnError = true
        warningsAsErrors = true
        checkDependencies = true
        // Newer versions are chosen on purpose, when a pull request moves them; targetSdk follows Play's yearly rule (above).
        disable += setOf("GradleDependency", "NewerVersionAvailable", "AndroidGradlePluginVersion", "OldTargetApi")
    }

    testOptions {
        unitTests.isReturnDefaultValues = true
    }

    // Only prod goes to Google Play; staging never does.
    playConfigs {
        register("prod") { enabled.set(true) }
    }
}

// Uploads to Play's internal testing, rolled out to every tester at once: `./gradlew publishProdReleaseBundle` (docs/android.md). The
// service account's key is a file on the build machine named by a Gradle property, never in this repository; without it every build still
// works, and only the upload fails. The release notes are src/main/play/release-notes/en-US/default.txt.
play {
    enabled.set(false)
    track.set("internal")
    releaseStatus.set(ReleaseStatus.COMPLETED)
    defaultToAppBundles.set(true)
    setting("gom.play.serviceAccountFile").takeIf(String::isNotEmpty)?.let { serviceAccountCredentials.set(file(it)) }
}

kotlin {
    compilerOptions {
        allWarningsAsErrors = true
    }
}

// A release is never built unsigned or with the debug key: a missing upload setting stops it before anything is built.
val uploadMissing = upload.filterValues(String::isEmpty).keys.map { "gom.upload.$it" }
val uploadStore = upload.getValue("storeFile").let { it.isNotEmpty() && file(it).isFile }
val checkUploadKey = tasks.register("checkUploadKey") {
    doFirst {
        if (uploadMissing.isNotEmpty()) {
            throw GradleException("A release is signed with Play's upload key; missing: ${uploadMissing.joinToString()}")
        }
        if (!uploadStore) throw GradleException("gom.upload.storeFile is not a file")
    }
}
tasks.matching { Regex("""pre\w+ReleaseBuild""").matches(it.name) && !Regex("NonMinified|Benchmark").containsMatchIn(it.name) }.configureEach { dependsOn(checkUploadKey) }

// One profile for every flavour, kept in the repository (src/main/generated/baselineProfiles) and packed into each release.
baselineProfile {
    mergeIntoMain = true
    saveInSrc = true
    automaticGenerationDuringBuild = false
}

dependencies {
    baselineProfile(project(":baselineprofile"))
    implementation(libs.androidx.profileinstaller)
    implementation(project(":core"))
    implementation(project(":notices"))
    // Calls and rooms (docs/voice-calls.md).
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

    // The tests of what the app is built on: notifications, sharing, the requests (app/src/test).
    testImplementation(project(":net"))
    testImplementation(project(":shares"))
    testImplementation(libs.junit)
    // Android's own org.json is only a stub in local unit tests.
    testImplementation(libs.json)
    // A server on this machine, over https.
    testImplementation(libs.okhttp)
    testImplementation(libs.okhttp.mockwebserver)
    testImplementation(libs.okhttp.tls)
}
