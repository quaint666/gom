import javax.inject.Inject

// What the app will share with the pages, as Kotlin written by the build from their own sources (src/Gom.Web/kotlin): the colours
// and the fixed lists. Needs Node and `npm ci` in src/Gom.Web. The app does not use it yet, so building the app needs neither.
plugins {
    alias(libs.plugins.android.library)
}

android {
    namespace = "io.github.quaint666.gom.shared"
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

/** The generator. It reads the pages' sources itself, so Gradle always runs it. */
abstract class GenerateKotlin @Inject constructor(private val exec: ExecOperations) : DefaultTask() {
    @get:Internal
    abstract val web: DirectoryProperty

    @get:OutputDirectory
    abstract val out: DirectoryProperty

    init {
        outputs.upToDateWhen { false }
    }

    @TaskAction
    fun generate() {
        exec.exec {
            workingDir = web.get().asFile
            commandLine("node", "kotlin/generate.mjs", out.get().asFile.path)
        }
    }
}

val generateKotlin = tasks.register<GenerateKotlin>("generateKotlin") {
    web = rootProject.layout.projectDirectory.dir("../src/Gom.Web")
}

androidComponents {
    onVariants { variant ->
        variant.sources.java?.addGeneratedSourceDirectory(generateKotlin, GenerateKotlin::out)
    }
}

dependencies {
    testImplementation(libs.junit)
}
