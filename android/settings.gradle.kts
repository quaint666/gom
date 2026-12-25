pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}

dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
    }
}

rootProject.name = "gom"
include(":app")
// The MLS library (Rust). The app does not use it yet, so building the app needs neither Rust nor the NDK.
include(":mls")
// Kotlin written from the pages' sources (colours, lists, words). The app does not use it yet, so building the app needs no Node.
include(":shared")
// The native app's core (requests, sealed sign-in, carry-over). The app does not use it yet.
include(":core")
