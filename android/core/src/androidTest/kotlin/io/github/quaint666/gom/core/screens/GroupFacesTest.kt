package io.github.quaint666.gom.core.screens

import android.graphics.Bitmap
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import io.github.quaint666.gom.core.chats.chat
import io.github.quaint666.gom.core.chats.last
import io.github.quaint666.gom.core.chats.list
import io.github.quaint666.gom.core.chats.said
import io.github.quaint666.gom.core.thread.history
import io.github.quaint666.gom.core.thread.message
import java.io.ByteArrayOutputStream
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.junit.After
import org.junit.Before
import org.junit.Rule
import org.junit.Test

/** Who sent a message in a group is shown by their picture, on the phone's screens against a server on the phone. */
class GroupFacesTest {
    @get:Rule val screen = createComposeRule()
    private val phone = Phone()
    private val server get() = phone.server
    private val members = "GET /api/conversations/g/members"

    @Before
    fun signedIn() {
        phone.kept.language = "en"
        phone.cookies.put("__Host-gom", "s1")
        server.route("GET /api/client", 200, """{"release":"4.0.0","limits":{"nameChars":60,"encryption":false}}""")
        server.route("GET /api/me", 200, ME)
        server.socket(object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                webSocket.send("""{"t":"ready","v":null}""")
            }
        })
        server.route("GET /api/conversations/g/reads", 200, """{"enabled":true,"reads":[],"delivered":[]}""")
        server.route("POST /api/conversations/g/read", 204)
        server.route("POST /api/conversations/g/delivered", 204)
        server.route("GET /api/conversations/g/messages", 200, history(message(1, "who is cooking")))
        server.route("GET /api/conversations", 200, list(chat("g", "Family", "group") {
            put("role", "member").put("memberCount", 2).put("lastSeq", 1).put("lastReadSeq", 1)
            last(said("who is cooking"))
        }))
        server.route(members, 200, """[{"id":"u2","displayName":"Lan","avatar":"a1","isMe":false,"role":"member","isFriend":true,""" +
            """"gomId":"lan","request":"none"}]""")
        // Lan's picture is plain red, a colour nothing else on the screen has.
        val red = ByteArrayOutputStream().also {
            Bitmap.createBitmap(IntArray(64) { android.graphics.Color.RED }, 8, 8, Bitmap.Config.ARGB_8888).compress(Bitmap.CompressFormat.PNG, 100, it)
        }.toByteArray()
        server.routeBytes("GET /api/avatars/a1", red)
    }

    @After
    fun stop() = phone.close()

    private fun enter() {
        screen.await("Family")
        screen.onNode(hasText("Family") and hasClickAction()).performClick()
        screen.await("who is cooking")
    }

    private fun pictureShown(): Boolean {
        val bitmap = screen.onRoot().captureToImage().asAndroidBitmap()
        val pixels = IntArray(bitmap.width * bitmap.height)
        bitmap.getPixels(pixels, 0, bitmap.width, 0, 0, bitmap.width, bitmap.height)
        return pixels.count { it == android.graphics.Color.RED } > 100
    }

    // Requirement: UX-21
    @Test
    fun a_senders_picture_is_there_on_entering_a_group_again_though_the_server_does_not_answer_for_the_members() {
        val gom = phone.gom()
        screen.setContent { GomScreens(gom, browse = {}, update = {}) }
        enter()
        screen.waitUntil(10_000) { pictureShown() }
        screen.onNodeWithContentDescription("Back").performClick()
        server.forget(members)
        server.route(members, 503)

        enter()

        screen.waitUntil(10_000) { pictureShown() }
    }
}
