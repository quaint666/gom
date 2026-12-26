// The Android notifications: a push made into a notification (one a conversation, Reply, "Mark as read", the run-out of a
// disappearing message) and the FCM registration. The released web-view app and the native app are both built on it, so it needs no
// Node. Each app gives it what is its own (`NoticeHost`): the requests, what a tap opens, how a reply is sent.
plugins {
    alias(libs.plugins.android.library)
}

android {
    namespace = "io.github.quaint666.gom.notices"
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
    api(project(":net"))
    implementation(libs.androidx.core)
    implementation(platform(libs.firebase.bom))
    implementation(libs.firebase.messaging)
}
