package io.github.quaint666.gom.core

import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

private class WebView(var held: String?) : WebViewData {
    var deleted = 0
    override fun cookies(origin: String): String? = held
    override fun delete() {
        deleted++
        held = null
    }
}

private const val ME = """{"id":"u1","gomId":"m_a75030d765","displayName":"Minh","isOwner":false}"""

class CarryOverTest {
    @get:Rule val folder = TemporaryFolder()
    private val server = Server()
    private val cookies by lazy { server.cookies(folder.root) }
    private val web = WebView("__Host-gom=s1; other=1; __Host-gom_device=d1")

    private fun run() = CarryOver(server.origin, web, cookies, server.http(cookies), server.kept(folder.root)).run()

    @After
    fun stop() = server.close()

    // Requirement: ACC-35
    @Test
    fun the_same_session_and_device_go_on_and_the_web_views_data_is_deleted() {
        server.answer(200, ME)

        val result = run()

        val sent = server.request()
        assertEquals("/api/me", sent.url.encodedPath)
        assertEquals("__Host-gom=s1; __Host-gom_device=d1", sent.headers["Cookie"])
        assertEquals(CarryOver.Result.SignedIn(Me("u1", "m_a75030d765", "Minh")), result)
        assertEquals("s1", cookies[SESSION_COOKIE])
        assertEquals("d1", cookies[DEVICE_COOKIE])
        assertEquals(1, web.deleted)
    }

    // Requirement: ACC-35
    @Test
    fun a_server_that_cannot_be_reached_deletes_nothing_and_a_later_start_finishes() {
        server.answer(503)
        assertEquals(CarryOver.Result.Retry, run())
        assertEquals(0, web.deleted)
        assertEquals("s1", cookies[SESSION_COOKIE])

        server.answer(200, ME)
        run()

        assertEquals(1, web.deleted)
    }

    // Requirement: ACC-35
    @Test
    fun an_answer_that_is_not_gom_s_deletes_nothing() {
        server.answer(200, "<html>Sign in to this network</html>")

        assertEquals(CarryOver.Result.Retry, run())
        assertEquals(0, web.deleted)
    }

    // Requirement: ACC-35
    @Test
    fun no_answer_at_all_deletes_nothing() {
        val http = server.http(cookies)
        server.stop()

        assertEquals(CarryOver.Result.Retry, CarryOver(server.origin, web, cookies, http, server.kept(folder.root)).run())
        assertEquals(0, web.deleted)
    }

    // Requirement: ACC-35, ACC-31
    @Test
    fun a_session_that_ran_out_leads_to_sign_in_and_wipes_nothing() {
        server.answer(401)

        assertEquals(CarryOver.Result.SignedOut(endedByYou = false), run())
        assertNull(cookies[SESSION_COOKIE])
        assertEquals("d1", cookies[DEVICE_COOKIE])
        assertEquals(0, web.deleted)
    }

    // Requirement: ACC-31
    @Test
    fun a_session_the_person_ended_wipes_what_the_web_view_held() {
        server.answer(401, """{"error":"ended_by_you","user":"u1"}""")

        assertEquals(CarryOver.Result.SignedOut(endedByYou = true), run())
        assertNull(cookies[SESSION_COOKIE])
        assertEquals(1, web.deleted)
    }

    // Requirement: PLT-37, PLT-38
    @Test
    fun an_app_too_old_keeps_everything() {
        server.answer(409, """{"error":"app_update_required"}""")

        assertEquals(CarryOver.Result.TooOld, run())
        assertEquals("s1", cookies[SESSION_COOKIE])
        assertEquals(0, web.deleted)
    }

    // Requirement: ACC-35
    @Test
    fun a_phone_with_no_web_view_cookies_asks_nothing() {
        web.held = null

        assertEquals(CarryOver.Result.Nothing, run())
        assertEquals(0, server.requests)
        assertEquals(0, web.deleted)
    }

    // Requirement: ACC-35
    @Test
    fun a_session_the_app_already_has_is_not_replaced_by_the_web_views() {
        cookies.put(SESSION_COOKIE, "new")
        server.answer(200, ME)

        run()

        assertEquals("__Host-gom=new; __Host-gom_device=d1", server.request().headers["Cookie"])
    }

    // Requirement: ACC-35
    @Test
    fun once_taken_over_the_web_view_is_not_looked_at_again() {
        server.answer(200, ME)
        run()
        web.held = "__Host-gom=other"

        assertEquals(CarryOver.Result.Nothing, run())
        assertEquals("s1", cookies[SESSION_COOKIE])
        assertEquals(1, server.requests)
    }

    // Requirement: ACC-35
    @Test
    fun a_web_view_that_cannot_be_started_is_tried_again() {
        val broken = object : WebViewData {
            override fun cookies(origin: String): String = throw IllegalStateException("no web view")
            override fun delete() {}
        }
        val kept = server.kept(folder.root)

        assertEquals(CarryOver.Result.Retry, CarryOver(server.origin, broken, cookies, server.http(cookies), kept).run())

        server.answer(200, ME)
        assertEquals(CarryOver.Result.SignedIn(Me("u1", "m_a75030d765", "Minh")), run())
    }

    // Requirement: PLT-54
    @Test
    fun with_no_answer_the_phone_is_signed_in_all_the_same_for_a_push() {
        server.answer(503)

        run()

        assertEquals("s1", cookies[SESSION_COOKIE])
    }
}
