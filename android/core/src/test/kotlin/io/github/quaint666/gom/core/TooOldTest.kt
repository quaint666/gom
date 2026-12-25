package io.github.quaint666.gom.core

import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** An app older than the lowest release served: it asks what is served and signs out, and sends nothing else. */
class TooOldTest {
    @get:Rule val folder = TemporaryFolder()
    private val server = Server()
    private val cookies by lazy { server.cookies(folder.root) }
    private val kept by lazy { server.kept(folder.root) }
    private val http by lazy { server.http(cookies) }

    @After
    fun stop() = server.close()

    private fun facts(minApp: String) = """{"release":"4.2.0","minApp":"$minApp","limits":{}}"""

    // Requirement: PLT-38
    @Test
    fun once_refused_nothing_else_is_sent() {
        server.answer(409, """{"error":"app_update_required"}""")
        server.answer(200)
        http.get("/api/me")

        val next = http.send("POST", "/api/conversations", "{}")

        assertTrue(http.tooOld)
        assertTrue(next.appTooOld)
        assertEquals(1, server.requests)
    }

    // Requirement: PLT-38, PLT-37
    @Test
    fun it_still_asks_what_is_served_and_signs_out() {
        server.answer(409, """{"error":"app_update_required"}""")
        server.answer(200, facts("5.0.0"))
        server.answer(204)
        http.get("/api/me")

        assertEquals(200, http.get("/api/client").status)
        assertEquals(204, http.send("DELETE", "/api/session", null).status)
    }

    // Requirement: PLT-38
    @Test
    fun a_newer_lowest_release_stops_the_app_before_it_is_refused() {
        server.answer(200, facts("4.0.1"))

        ClientAddress(http, kept).read()

        assertTrue(http.tooOld)
        assertTrue(http.get("/api/me").appTooOld)
        assertEquals(1, server.requests)
    }

    // Requirement: PLT-38
    @Test
    fun the_releases_are_compared_as_numbers() {
        for ((lowest, old) in listOf("4.0.0" to false, "3.9.9" to false, "0.0.0" to false, "10.0.0" to true, "4.0.10" to true, "soon" to false)) {
            val http = server.http(cookies)

            http.served(lowest)

            assertEquals(lowest, old, http.tooOld)
        }
    }

    // Requirement: PLT-38
    @Test
    fun a_server_that_serves_the_release_again_lets_it_go_on() {
        server.answer(200, facts("9.0.0"))
        server.answer(200, facts("0.0.0"))
        server.answer(200)
        val address = ClientAddress(http, kept)
        address.read()

        address.read()

        assertFalse(http.tooOld)
        assertEquals(200, http.get("/api/me").status)
    }

    // Requirement: PLT-38
    @Test
    fun the_next_start_knows_it_from_the_answer_that_was_kept() {
        server.answer(200, facts("9.0.0"))
        ClientAddress(http, kept).read()

        val later = server.http(cookies)
        ClientAddress(later, server.kept(folder.root))

        assertTrue(later.tooOld)
    }

    // Requirement: PLT-38
    @Test
    fun an_answer_that_cannot_be_read_leaves_the_kept_one() {
        server.answer(200, facts("0.0.0"))
        server.answer(200, "<html>Sign in to this network</html>")
        server.answer(503)
        val address = ClientAddress(http, kept)
        address.read()

        assertEquals("4.2.0", address.read()?.release)
        assertEquals("4.2.0", address.read()?.release)
        assertEquals("4.2.0", ClientAddress(server.http(cookies), server.kept(folder.root)).kept()?.release)
    }

    // Requirement: ACC-14
    @Test
    fun the_accounts_language_and_colours_are_kept_from_the_carry_over() {
        val web = object : WebViewData {
            override fun cookies(origin: String) = "__Host-gom=s1"
            override fun delete() {}
        }
        server.answer(200, """{"id":"u1","gomId":"m_a","displayName":"Minh","language":"en","palette":"troi"}""")

        CarryOver(server.origin, web, cookies, http, kept).run()

        assertEquals("en", server.kept(folder.root).language)
        assertEquals("troi", server.kept(folder.root).palette)
    }
}
