import com.android.build.api.variant.HostTestBuilder
import javax.inject.Inject

// What the app will share with the pages, as Kotlin written by the build from their own sources (src/Gom.Web/kotlin): the colours,
// the fixed lists and the words; and the press of a button (Press.kt). Needs Node and `npm ci` in src/Gom.Web.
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

dependencies {
    // Press.kt, which the app's screens and the call's share. No composables, so no Compose compiler here.
    implementation(platform(libs.compose.bom))
    implementation(libs.compose.foundation)
}

/** The generator: `main`, what the module compiles, or `test`, what its unit tests run. It reads the pages' sources itself, so Gradle
 * always runs it. Each is a task of its own, so that each has a folder of its own. */
abstract class GenerateKotlin @Inject constructor(private val exec: ExecOperations) : DefaultTask() {
    @get:Internal
    abstract val web: DirectoryProperty

    @get:Input
    abstract val kind: Property<String>

    @get:OutputDirectory
    abstract val out: DirectoryProperty

    init {
        outputs.upToDateWhen { false }
    }

    @TaskAction
    fun generate() {
        exec.exec {
            workingDir = web.get().asFile
            commandLine("node", "kotlin/generate.mjs", kind.get(), out.get().asFile.path)
        }
    }
}

fun generator(name: String, of: String) = tasks.register<GenerateKotlin>(name) {
    web = rootProject.layout.projectDirectory.dir("../src/Gom.Web")
    kind = of
}

val generateKotlin = generator("generateKotlin", "main")
val generateKotlinTests = generator("generateKotlinTests", "test")
val generateResources = generator("generateResources", "res")

androidComponents {
    onVariants { variant ->
        variant.sources.java?.addGeneratedSourceDirectory(generateKotlin, GenerateKotlin::out)
        variant.sources.res?.addGeneratedSourceDirectory(generateResources, GenerateKotlin::out)
        variant.hostTests[HostTestBuilder.UNIT_TEST_TYPE]?.sources?.java?.addGeneratedSourceDirectory(generateKotlinTests, GenerateKotlin::out)
    }
}

dependencies {
    testImplementation(libs.junit)
}
