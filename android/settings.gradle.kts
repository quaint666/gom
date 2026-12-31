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
// The MLS library (Rust). The released app does not use it, so building that needs neither Rust nor the NDK; :core does.
include(":mls")
// Kotlin written from the pages' sources (colours, lists, words). The app does not use it yet, so building the app needs no Node.
include(":shared")
// How the app asks Gom (requests, cookies): the app and :core are built on it.
include(":net")
// The notifications: made from a push, with Reply and "Mark as read": both apps are built on it (it needs no Node).
include(":notices")
// Calls: the ringing, the call screen and the protocol, moved out of the released app; both apps are built on it (no Node).
include(":calls")
// What another app shares into Gom: both apps are built on it (it needs no Node).
include(":shares")
// What the app is: its screens, requests, encryption and what the phone keeps.
include(":core")
// Drives the app on an emulator to write its Baseline Profile, and times its start (docs/android.md). Nothing of it ships.
include(":baselineprofile")
