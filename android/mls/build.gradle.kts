import com.android.build.api.dsl.ManagedVirtualDevice
import javax.inject.Inject

// Gom's MLS library: the Rust crate in rust/, built for the phones' processors (arm64, and 32-bit
// ARM) and the emulator's (x86_64), with the Kotlin
// that UniFFI writes for it. Needs rustup (rust/rust-toolchain.toml says which Rust) and the NDK named in libs.versions.toml.
plugins {
    alias(libs.plugins.android.library)
}

android {
    namespace = "io.github.quaint666.gom.mls"
    compileSdk { version = release(libs.versions.compileSdk.get().toInt()) { minorApiLevel = libs.versions.compileSdkMinor.get().toInt() } }
    ndkVersion = libs.versions.ndk.get()

    defaultConfig {
        minSdk = libs.versions.minSdk.get().toInt()
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        consumerProguardFiles("consumer-rules.pro")
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    // An emulator with 16 KB pages, which Gradle makes and removes itself: `./gradlew :mls:pages16kDebugAndroidTest`.
    testOptions {
        managedDevices {
            localDevices {
                create("pages16k") {
                    device = "Pixel 2"
                    sdkVersion = 36
                    systemImageSource = "google_apis"
                    testedAbi = "x86_64"
                    pageAlignment = ManagedVirtualDevice.PageAlignment.FORCE_16KB_PAGES
                }
            }
        }
    }
}

/** Cargo, run in rust/. It keeps its own account of what has changed, so Gradle always asks it. */
abstract class CargoTask @Inject constructor(private val exec: ExecOperations) : DefaultTask() {
    @get:Internal
    abstract val crate: DirectoryProperty

    @get:OutputDirectory
    abstract val out: DirectoryProperty

    init {
        outputs.upToDateWhen { false }
    }

    protected fun cargo(vararg arguments: String, environment: Map<String, String> = emptyMap()) {
        exec.exec {
            workingDir = crate.get().asFile
            environment(environment)
            commandLine("cargo", *arguments)
        }
    }

    protected fun built(path: String): File {
        val target = System.getenv("CARGO_TARGET_DIR")?.let { crate.get().asFile.resolve(it) } ?: crate.get().asFile.resolve("target")
        return target.resolve(path)
    }
}

/** libgom_mls.so for each processor, linked by the NDK's clang. */
abstract class CargoLibraries : CargoTask {
    @Inject
    constructor(exec: ExecOperations) : super(exec)

    @get:Internal
    abstract val ndk: DirectoryProperty

    @get:Input
    abstract val minSdk: Property<Int>

    @TaskAction
    fun build() {
        val clang = ndk.get().asFile.resolve("toolchains/llvm/prebuilt/linux-x86_64/bin")
        // Android's name for the processor, Rust's, and the NDK's clang, which spells 32-bit ARM its own way.
        for ((abi, target, compiler) in listOf(
            Triple("arm64-v8a", "aarch64-linux-android", "aarch64-linux-android"),
            Triple("armeabi-v7a", "armv7-linux-androideabi", "armv7a-linux-androideabi"),
            Triple("x86_64", "x86_64-linux-android", "x86_64-linux-android"),
        )) {
            val linker = "CARGO_TARGET_${target.uppercase().replace('-', '_')}_LINKER"
            cargo(
                "build", "--release", "--locked", "--lib", "--target", target,
                environment = mapOf(linker to clang.resolve("$compiler${minSdk.get()}-clang").path),
            )
            built("$target/release/libgom_mls.so").copyTo(out.get().asFile.resolve("$abi/libgom_mls.so"), overwrite = true)
        }
    }
}

/** The Kotlin interface, read by UniFFI from a build for this machine (a stripped library no longer says what it holds). */
abstract class CargoBindings : CargoTask {
    @Inject
    constructor(exec: ExecOperations) : super(exec)

    @TaskAction
    fun generate() {
        cargo("build", "--locked", "--lib")
        cargo(
            "run", "--locked", "--features", "bindgen", "--bin", "uniffi-bindgen", "--", "generate",
            built("debug/libgom_mls.so").path, "--language", "kotlin", "--no-format", "--out-dir", out.get().asFile.path,
        )
    }
}

val cargoLibraries = tasks.register<CargoLibraries>("cargoLibraries") {
    crate = layout.projectDirectory.dir("rust")
    ndk = androidComponents.sdkComponents.ndkDirectory
    minSdk = libs.versions.minSdk.get().toInt()
}
val cargoBindings = tasks.register<CargoBindings>("cargoBindings") {
    crate = layout.projectDirectory.dir("rust")
}

androidComponents {
    onVariants { variant ->
        variant.sources.jniLibs?.addGeneratedSourceDirectory(cargoLibraries, CargoTask::out)
        variant.sources.java?.addGeneratedSourceDirectory(cargoBindings, CargoTask::out)
    }
}

dependencies {
    implementation(libs.jna) { artifact { type = "aar" } }

    androidTestImplementation(libs.junit)
    androidTestImplementation(libs.androidx.test.runner)
}
