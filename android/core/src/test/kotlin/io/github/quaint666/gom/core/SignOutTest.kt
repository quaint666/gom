package io.github.quaint666.gom.core

import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class SignOutTest {
    @get:Rule val folder = TemporaryFolder()
    private val server = Server()
    private val cookies by lazy { server.cookies(folder.root).apply { put(SESSION_COOKIE, "s1"); put(DEVICE_COOKIE, "d1") } }
    private var deleted = 0
    private val web = object : WebViewData {
        override fun cookies(origin: String): String? = null
        override fun delete() { deleted++ }
    }

    private fun signOut() = SignOut(server.http(cookies), cookies, web).run()

    @After
    fun stop() = server.close()

    // Requirement: PLT-38
    @Test
    fun signing_out_ends_the_session_and_keeps_the_device_known() {
        server.answer(204)

        assertEquals(SignOut.Result.DONE, signOut())

        val sent = server.request()
        assertEquals("DELETE /api/session", "${sent.method} ${sent.url.encodedPath}")
        assertNull(cookies[SESSION_COOKIE])
        assertEquals("d1", cookies[DEVICE_COOKIE])
        assertEquals(1, deleted)
    }

    // Requirement: PLT-38
    @Test
    fun a_session_already_over_is_signed_out() {
        server.answer(401)

        assertEquals(SignOut.Result.DONE, signOut())
        assertNull(cookies[SESSION_COOKIE])
    }

    // Requirement: PLT-38
    @Test
    fun a_sign_out_the_server_did_not_take_keeps_everything() {
        server.answer(500)
        server.answer(403, """{"error":"bad_origin"}""")

        assertEquals(SignOut.Result.SERVER, signOut())
        assertEquals(SignOut.Result.OTHER, signOut())
        assertEquals("s1", cookies[SESSION_COOKIE])
        assertEquals(0, deleted)
    }

    // Requirement: PLT-38
    @Test
    fun with_no_connection_nothing_is_dropped() {
        val http = server.http(cookies)
        server.stop()

        assertEquals(SignOut.Result.NO_CONNECTION, SignOut(http, cookies, web).run())
        assertEquals("s1", cookies[SESSION_COOKIE])
        assertEquals(0, deleted)
    }
}
