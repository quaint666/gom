package io.github.quaint666.gom.core

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class CookieStoreTest {
    @get:Rule val folder = TemporaryFolder()
    private val file by lazy { File(folder.root, "session.sealed") }

    // Requirement: SEC-29
    @Test
    fun what_is_written_holds_no_cookie_and_is_read_again_with_the_same_key() {
        val seal = testSeal()
        CookieStore(file, seal).put(SESSION_COOKIE, "secret-session-value")

        assertFalse(file.readText(Charsets.ISO_8859_1).contains("secret-session-value"))
        assertFalse(file.readText(Charsets.ISO_8859_1).contains(SESSION_COOKIE))
        assertEquals("secret-session-value", CookieStore(file, seal)[SESSION_COOKIE])
    }

    // Requirement: SEC-29
    @Test
    fun a_file_that_cannot_be_opened_holds_no_cookie() {
        CookieStore(file, testSeal()).put(SESSION_COOKIE, "s1")

        assertNull(CookieStore(file, testSeal())[SESSION_COOKIE])
        file.writeBytes(byteArrayOf(1, 2, 3))
        assertNull(CookieStore(file, testSeal())[SESSION_COOKIE])
    }

    // Requirement: SEC-29
    @Test
    fun only_gom_s_two_cookies_are_kept() {
        val cookies = CookieStore(file, testSeal())

        cookies.put("CF_Authorization", "x")

        assertNull(cookies["CF_Authorization"])
        assertNull(cookies.header())
    }
}
