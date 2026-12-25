// How the Android app asks Gom: the requests, the two cookies and what an answer says. Both the released web-view app and the native
// app's core are built on it, so it needs no Node (the generated words and colours are :shared's).
plugins {
    alias(libs.plugins.android.library)
}

android {
    namespace = "io.github.quaint666.gom.net"
    compileSdk { version = release(libs.versions.compileSdk.get().toInt()) { minorApiLevel = libs.versions.compileSdkMinor.get().toInt() } }

    defaultConfig {
        minSdk = libs.versions.minSdk.get().toInt()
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
}

kotlin {
    compilerOptions {
        allWarningsAsErrors = true
    }
}

dependencies {
    // Its types are in what this module offers (a client, a request, an address).
    api(libs.okhttp)
}
