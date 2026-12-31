plugins {
    alias(libs.plugins.android.test)
    alias(libs.plugins.baselineprofile)
}

// Run against a server with made-up people, never a real one (docs/android.md, "Baseline Profile").
android {
    namespace = "io.github.quaint666.gom.baselineprofile"
    compileSdk { version = release(libs.versions.compileSdk.get().toInt()) { minorApiLevel = libs.versions.compileSdkMinor.get().toInt() } }
    defaultConfig {
        minSdk = libs.versions.minSdk.get().toInt()
        targetSdk = 36
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }
    targetProjectPath = ":app"
    flavorDimensions += "server"
    productFlavors {
        create("prod") { dimension = "server" }
        create("staging") { dimension = "server" }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

baselineProfile {
    useConnectedDevices = true
}

// The journey reads the built app's own package name, which differs by flavour.
androidComponents {
    onVariants { variant ->
        val built = variant.artifacts.getBuiltArtifactsLoader()
        variant.instrumentationRunnerArguments.put("targetAppId", variant.testedApks.map { requireNotNull(built.load(it)).applicationId })
    }
}

kotlin {
    compilerOptions {
        allWarningsAsErrors = true
    }
}

dependencies {
    implementation(libs.benchmark.macro)
    implementation(libs.uiautomator)
    implementation(libs.androidx.test.junit)
}
