package io.github.quaint666.gom.core.screens

import androidx.activity.ComponentActivity
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Rule
import org.junit.Test

private const val WHO = """{"id":"u1","gomId":"minh_tam","displayName":"Minh Tâm","language":"en","standing":"member",
    "termsNeeded":false,"palette":"ngoc","pattern":"plain"}"""

/** What opening the app asks the server for. */
class LaunchTest {
    @get:Rule val screen = createAndroidComposeRule<ComponentActivity>()
    private val phone = Phone()
    private val server get() = phone.server

    private val asked = listOf("/api/client", "/api/me", "/api/conversations", "/api/friends", "/api/me/notices", "/api/blocks",
        "/api/sessions", "/api/sticker-packs")

    @Before
    fun serve() {
        phone.kept.language = "en"
        phone.cookies.put("__Host-gom", "s1")
        server.route("GET /api/client", 200, """{"release":"4.0.0","limits":{}}""")
        server.route("GET /api/me", 200, WHO)
        server.route("GET /api/conversations", 200, "[]")
        server.route("GET /api/friends", 200, """{"friends":[],"incoming":[],"outgoing":[]}""")
        server.route("GET /api/me/notices", 200, "[]")
        server.route("GET /api/blocks", 200, "[]")
        server.route("GET /api/sessions", 200, "[]")
        server.route("GET /api/sticker-packs", 200, """{"packs":[]}""")
    }

    @After
    fun stop() = phone.close()

    private fun times() = asked.associateWith { server.sent("GET $it").size }

    private fun open() {
        val gom = phone.gom()
        screen.setContent { GomScreens(gom, browse = {}, update = {}, link = null, linkDone = {}) }
    }

    /** Waits until nothing more is being asked for. */
    private fun settle() {
        screen.waitUntil(15_000) { times().filterKeys { it != "/api/me" }.values.all { it > 0 } }
        screen.waitForIdle()
        Thread.sleep(3_000)
        screen.waitForIdle()
    }

    // Requirement: PLT-57
    @Test
    fun opening_the_app_asks_for_nothing_twice() {
        server.connects()
        open()

        settle()

        assertEquals(asked.associateWith { 1 }, times())
    }
}
