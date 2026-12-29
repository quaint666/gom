package io.github.quaint666.gom

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** An invite link opens the app, and only the build's own server's `/join/` link does (the server's side is `AppLinks` in the server). */
class InviteLinksTest {
    private val manifest = File("src/main/AndroidManifest.xml").readText()
    private val filter = Regex("""<intent-filter android:autoVerify="true">.*?</intent-filter>""", RegexOption.DOT_MATCHES_ALL).find(manifest)?.value

    // Requirement: PLT-8
    @Test
    fun the_main_screen_takes_a_verified_https_join_link_for_this_builds_server() {
        assertTrue("an intent filter with autoVerify", filter != null)
        val f = filter!!
        for (part in listOf("android.intent.action.VIEW", "android.intent.category.DEFAULT", "android.intent.category.BROWSABLE")) assertTrue(part, f.contains(part))
        val data = Regex("""<data ([^>]*)/>""").findAll(f).map { it.groupValues[1].trim() }.toList()
        // The reset and friend links beside it are ACC-38's.
        assertEquals(listOf("""android:scheme="https"""", """android:host="${'$'}{gomHost}"""", """android:pathPrefix="/join/"""",
            """android:pathPrefix="/reset/"""", """android:pathPrefix="/add/""""), data)
    }

    // Requirement: PLT-8
    @Test
    fun the_host_comes_from_each_flavours_own_server_setting_and_is_never_a_custom_scheme() {
        val gradle = File("build.gradle.kts").readText()
        assertTrue(gradle.contains("""val address = setting(prefix + "baseUrl")"""))
        assertTrue(gradle.contains("""manifestPlaceholders["gomHost"] = hostOf(address)"""))
        assertTrue(gradle.contains("""ifEmpty { "gom.invalid" }"""))
        assertFalse(manifest.contains("""android:scheme="gom""""))
    }
}
