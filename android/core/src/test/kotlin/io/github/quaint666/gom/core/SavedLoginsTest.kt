package io.github.quaint666.gom.core

import java.io.File
import org.junit.Assert.assertTrue
import org.junit.Test

class SavedLoginsTest {
    // Requirement: PLT-59
    @Test
    fun the_app_names_its_site_so_that_logins_saved_there_are_offered_in_it() {
        val manifest = File("../native/src/main/AndroidManifest.xml").readText()
        val build = File("../native/build.gradle.kts").readText()

        assertTrue("android:name=\"asset_statements\" android:resource=\"@string/asset_statements\"" in manifest)
        assertTrue("resValue(\"string\", \"asset_statements\"" in build && "}/.well-known/assetlinks.json" in build)
    }
}
