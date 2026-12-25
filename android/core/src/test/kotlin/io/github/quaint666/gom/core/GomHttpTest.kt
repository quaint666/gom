package io.github.quaint666.gom.core

import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class GomHttpTest {
    @get:Rule val folder = TemporaryFolder()
    private val server = Server()
    private val cookies by lazy { server.cookies(folder.root) }
    private val http by lazy { server.http(cookies) }

    @After
    fun stop() = server.close()

    // Requirement: SEC-2
    @Test
    fun a_change_carries_the_servers_own_origin() {
        server.answer(200)

        http.send("PUT", "/api/me/language", """{"language":"en"}""")

        val sent = server.request()
        assertEquals("PUT", sent.method)
        assertEquals(server.origin, sent.headers["Origin"])
        assertEquals("""{"language":"en"}""", sent.body?.utf8())
        assertEquals("application/json; charset=utf-8", sent.headers["Content-Type"])
    }

    // Requirement: PLT-37, ACC-8
    @Test
    fun every_request_names_the_apps_release_and_that_it_is_the_android_app() {
        server.answer(200)

        http.get("/api/me")

        val sent = server.request()
        assertEquals("4.0.0", sent.headers["Gom-App-Version"])
        assertEquals("GomAndroid/4.0.0 (Android 16)", sent.headers["User-Agent"])
        assertNull(sent.headers["Gom-Page-Version"])
    }

    // Requirement: SEC-29
    @Test
    fun the_two_cookies_go_with_a_request() {
        cookies.put(SESSION_COOKIE, "s1")
        cookies.put(DEVICE_COOKIE, "d1")
        server.answer(200)

        http.get("/api/me")

        assertEquals("__Host-gom=s1; __Host-gom_device=d1", server.request().headers["Cookie"])
    }

    // Requirement: ACC-35
    @Test
    fun a_renewed_cookie_is_kept_for_the_next_request() {
        cookies.put(SESSION_COOKIE, "s1")
        server.answer(200, "", "Set-Cookie" to "__Host-gom=s2; expires=Fri, 01 Jan 2100 00:00:00 GMT; path=/; secure; samesite=lax; httponly",
            "Set-Cookie" to "__Host-gom_device=d2; path=/; secure; httponly")
        server.answer(200)

        http.get("/api/me")
        http.get("/api/me")

        server.request()
        assertEquals("__Host-gom=s2; __Host-gom_device=d2", server.request().headers["Cookie"])
    }

    // Requirement: SEC-29
    @Test
    fun a_cookie_the_server_takes_back_is_dropped() {
        cookies.put(SESSION_COOKIE, "s1")
        cookies.put(DEVICE_COOKIE, "d1")
        server.answer(204, "", "Set-Cookie" to "__Host-gom=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/; secure")

        http.send("DELETE", "/api/session", null)

        assertNull(cookies[SESSION_COOKIE])
        assertEquals("d1", cookies[DEVICE_COOKIE])
    }

    // Requirement: SEC-29
    @Test
    fun a_redirect_is_not_followed() {
        cookies.put(SESSION_COOKIE, "s1")
        server.answer(302, "", "Location" to "/elsewhere")
        server.answer(200)

        val answer = http.get("/api/me")

        assertEquals(302, answer.status)
        assertEquals(1, server.requests)
    }

    // Requirement: SEC-29
    @Test
    fun nothing_is_sent_to_an_address_that_is_not_a_path_on_gom() {
        cookies.put(SESSION_COOKIE, "s1")

        assertThrows(IllegalArgumentException::class.java) { http.get("@evil.example/api/me") }
        assertThrows(IllegalArgumentException::class.java) { http.get("https://evil.example/api/me") }
    }

    // Requirement: SEC-29
    @Test
    fun only_an_https_origin_is_taken() {
        for (origin in listOf("http://gom.example", "https://gom.example/path", "https://someone@gom.example", "")) {
            assertThrows(origin, IllegalArgumentException::class.java) { GomHttp(origin, "4.0.0", "16", cookies) }
        }
    }

    // Requirement: ACC-31
    @Test
    fun a_session_the_person_ended_is_told_apart_from_one_that_ran_out() {
        server.answer(401, """{"error":"ended_by_you","user":"u1"}""")
        server.answer(401)

        val ended = http.get("/api/me")
        val ranOut = http.get("/api/me")

        assertEquals("u1", ended.endedByYou)
        assertNull(ranOut.endedByYou)
        assertEquals(401, ranOut.status)
    }

    // Requirement: PLT-37
    @Test
    fun a_refusal_of_an_old_app_is_known_apart_from_a_pages_update() {
        server.answer(409, """{"error":"update_required"}""")
        server.answer(409, """{"error":"app_update_required"}""")

        val page = http.get("/api/me")
        assertEquals("update_required", page.error)
        assertTrue(!page.appTooOld)
        assertTrue(http.get("/api/me").appTooOld)
    }

    // Requirement: PLT-38
    @Test
    fun once_refused_as_too_old_nothing_more_is_sent_and_no_socket_is_opened() {
        server.answer(409, """{"error":"app_update_required"}""")

        http.execute(http.request("/api/calls/c1").get().build()).close()
        val next = http.execute(http.request("/api/me").get().build())

        assertEquals(409, next.code)
        assertEquals(1, server.requests)
        assertNull(http.socket())
    }

    // no requirement: a lost network is an answer, not a crash
    @Test
    fun a_server_that_cannot_be_reached_answers_with_status_0() {
        val http = this.http
        server.stop()

        assertEquals(0, http.get("/api/me").status)
    }
}
