package io.github.quaint666.gom.calls

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ProtocolTest {
    // Requirement: SEC-12
    @Test
    fun a_call_description_is_sound_then_at_most_a_camera_and_a_screen_and_nothing_else() {
        val sound = "m=audio 9 UDP/TLS/RTP/SAVPF 111"
        val picture = "m=video 9 UDP/TLS/RTP/SAVPF 96"
        assertEquals(0, CallProtocol.videos("v=0\r\n$sound\r\na=mid:0\r\n"))
        assertEquals(0, CallProtocol.videos("v=0\n$sound\n"))
        assertEquals(1, CallProtocol.videos("v=0\r\n$sound\r\n$picture\r\n"))
        assertEquals(2, CallProtocol.videos("v=0\r\n$sound\r\n$picture\r\n$picture\r\n"))
        assertNull(CallProtocol.videos("v=0\r\ns=-\r\n"))
        assertNull(CallProtocol.videos("v=0\r\n$picture\r\n"))
        assertNull(CallProtocol.videos("v=0\r\n$sound\r\n$sound\r\n"))
        assertNull(CallProtocol.videos("v=0\r\n$sound\r\n$picture\r\n$sound\r\n"))
        assertNull(CallProtocol.videos("v=0\r\n$sound\r\n$picture\r\n$picture\r\n$picture\r\n"))
        assertNull(CallProtocol.videos("v=0\r\n$sound\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\n"))
        assertNull(CallProtocol.videos("v=0\r\n$sound\ra=x\r$picture\r\nm=application 9 x\r\n"))
    }

    /** The page's scripts, beside the app in this repository (unit tests run in android/app). */
    private fun page(name: String): String = File("../../src/Gom.Web/Scripts/$name").readText()

    /** A number the page's script exports: `export const NAME = 1_000;`. */
    private fun constant(script: String, name: String): Long {
        val m = Regex("""export const $name = ([\d_]+);""").find(script) ?: error("$name is not in the page's script")
        return m.groupValues[1].replace("_", "").toLong()
    }

    // no requirement: how the app reads what the server answers
    @Test
    fun a_refusal_carries_the_other_calls_id() {
        assertEquals(Reply.Failed("call_waiting", 409, "abc"), HttpCallServer.refusal("""{"error":"call_waiting","id":"abc"}""", 409))
        assertEquals(Reply.Failed(null, 502), HttpCallServer.refusal("<html>", 502))
    }

    // no requirement: the app keeping the page's timings and limits
    @Test
    fun the_version_and_timings_are_the_pages() {
        val call = page("calls/call.tsx")
        assertEquals(constant(page("api.ts"), "CALL_PROTOCOL"), CallProtocol.VERSION.toLong())
        assertEquals(constant(call, "GATHER_MS"), CallProtocol.GATHER_MS)
        assertEquals(constant(call, "ENDED_MS"), CallProtocol.ENDED_MS)
        assertEquals(constant(call, "NOTE_MS"), CallProtocol.NOTE_MS)
        assertEquals(constant(call, "RECONNECT_AFTER_MS"), CallProtocol.RECONNECT_AFTER_MS)
        assertEquals(constant(call, "RECONNECT_EVERY_MS"), CallProtocol.RECONNECT_EVERY_MS)
        assertEquals(constant(call, "GIVE_UP_MS"), CallProtocol.GIVE_UP_MS)
        assertEquals(constant(call, "ANSWER_WAIT_MS"), CallProtocol.ANSWER_WAIT_MS)
        assertEquals(constant(call, "CONNECT_MS"), CallProtocol.CONNECT_MS)
        assertEquals(constant(call, "RENEW_BEFORE_S"), CallProtocol.RENEW_BEFORE_S)
    }

    // no requirement: the app keeping the page's timings and limits
    @Test
    fun the_camera_is_asked_for_and_limited_as_the_page_does() {
        assertEquals(constant(page("calls/video.ts"), "VIDEO_MAX_BITRATE"), CallProtocol.VIDEO_MAX_BITRATE.toLong())
        assertTrue("width: { ideal: ${CallProtocol.VIDEO_WIDTH} }, height: { ideal: ${CallProtocol.VIDEO_HEIGHT} }" in page("main.ts"))
    }

    // Requirement: CAL-22
    @Test
    fun a_shared_screen_is_sent_as_the_page_sends_one() {
        assertEquals(2_500_000, CallProtocol.SCREEN_MAX_BITRATE)
        assertEquals(constant(page("calls/video.ts"), "CAMERA_WHILE_SHARING"), CallProtocol.CAMERA_WHILE_SHARING.toLong())
        assertEquals(constant(page("calls/screen.ts"), "SCREEN_MAX_BITRATE"), CallProtocol.SCREEN_MAX_BITRATE.toLong())
    }

    // Requirement: CAL-22
    @Test
    fun the_voice_carrying_the_phones_sound_has_the_pages_limit() {
        assertEquals(96_000, CallProtocol.SOUND_SHARING_BITRATE)
        assertEquals(constant(page("calls/screen.ts"), "SOUND_SHARING_BITRATE"), CallProtocol.SOUND_SHARING_BITRATE.toLong())
    }

    // Requirement: CAL-23
    @Test
    fun the_capture_is_at_most_1920_on_its_longer_side() {
        assertEquals(1920, CallProtocol.SCREEN_LONG_SIDE)
        assertEquals(864 to 1920, captureSize(1080, 2400))
        assertEquals(1920 to 864, captureSize(2400, 1080))
        assertEquals(720 to 1280, captureSize(720, 1280))
        val (w, h) = captureSize(1081, 1921)
        assertTrue(w % 2 == 0 && h % 2 == 0 && w <= 1920 && h <= 1920)
    }

    // Requirement: CAL-24
    @Test
    fun a_shared_screen_is_zoomed_as_far_as_the_page_zooms_a_picture() {
        assertEquals(constant(page("zoom.tsx"), "ZOOM_MAX"), CallProtocol.SCREEN_ZOOM_MAX.toLong())
    }

    // Requirement: CAL-17
    @Test
    fun a_login_is_renewed_ten_minutes_before_it_runs_out_or_at_half_its_life() {
        assertEquals((3 * 3600 - 600) * 1000L, CallProtocol.renewAfterMs(3 * 3600))
        assertEquals(300_000L, CallProtocol.renewAfterMs(600))
    }

    private val id = "0b6c7f6e-3c1a-4b8e-9d55-1f2a3b4c5d6e"
    private val chat = "6f1e2d3c-4b5a-4968-8776-655443322110"

    // no requirement: reading what the server sends
    @Test
    fun reads_the_servers_with_one_address_or_several() {
        val s = Servers.parse("""{"iceServers":[{"urls":"stun:stun.example:3478"},{"urls":["turn:t.example:3478?transport=udp","turns:t.example:443"],"username":"u","credential":"p"}],"relay":true,"seconds":10800}""")!!
        assertEquals(listOf(IceServer(listOf("stun:stun.example:3478")), IceServer(listOf("turn:t.example:3478?transport=udp", "turns:t.example:443"), "u", "p")), s.iceServers)
        assertEquals(true, s.relay)
        assertEquals(10800L, s.seconds)
        assertEquals(false, s.video)
        assertEquals(true, Servers.parse("""{"iceServers":[],"relay":false,"seconds":1,"video":true}""")!!.video)
        assertEquals(false, s.screen)
        assertEquals(true, Servers.parse("""{"iceServers":[],"relay":false,"seconds":1,"video":true,"screen":true}""")!!.screen)
        assertNull(Servers.parse("{}"))
    }

    // no requirement: reading what the server sends
    @Test
    fun reads_a_call_as_the_server_describes_it() {
        val c = CallInfo.parse("""{"id":"$id","conversationId":"$chat","state":"ringing","outcome":null,"caller":{"id":"x","displayName":"Minh"},"offer":"v=0","answer":null,"sdp":null,"ringSeconds":45,"aliveSeconds":30}""")!!
        assertEquals(CallInfo(id, chat, "ringing", null, "Minh", null, "v=0", null, null, 45, 30), c)
        // The caller's picture, by its id; anything that is not an id (it goes into an address) is no picture.
        val pictured = CallInfo.parse("""{"id":"$id","conversationId":"$chat","state":"ringing","caller":{"displayName":"Minh","avatar":"$chat"},"ringSeconds":45,"aliveSeconds":30}""")!!
        assertEquals(chat, pictured.callerAvatar)
        assertNull(CallInfo.parse("""{"id":"$id","conversationId":"$chat","state":"ringing","caller":{"displayName":"Minh","avatar":"../me"},"ringSeconds":45,"aliveSeconds":30}""")!!.callerAvatar)
        val later = CallInfo.parse("""{"id":"$id","conversationId":"$chat","state":"active","caller":{"displayName":"Minh"},"sdp":{"type":"offer","sdp":"v=0 x","rev":2},"ringSeconds":45,"aliveSeconds":30}""")!!
        assertEquals(Description("offer", "v=0 x", 2), later.sdp)
        val seen = CallInfo.parse("""{"id":"$id","conversationId":"$chat","state":"active","ringSeconds":45,"aliveSeconds":30,"video":true,"peerCamera":true}""")!!
        assertEquals(true to true, seen.video to seen.peerCamera)
        assertFalse(seen.peerScreen)
        assertTrue(CallInfo.parse("""{"id":"$id","conversationId":"$chat","state":"active","ringSeconds":45,"aliveSeconds":30,"peerScreen":true}""")!!.peerScreen)
        assertNull(CallInfo.parse("""{"id":"../x","conversationId":"$chat","state":"ringing","ringSeconds":45,"aliveSeconds":30}"""))
        assertNull(CallInfo.parse("""{"id":"$id","conversationId":"$chat","state":"ringing"}"""))   // the server's times are needed
    }

    // no requirement: reading what the server sends
    @Test
    fun reads_the_call_frames_and_nothing_else() {
        assertEquals(Frame.Incoming(id, chat, "Minh"), Frame.parse("""{"t":"call","id":"$id","c":"$chat","kind":"incoming","from":{"id":"x","displayName":"Minh"}}"""))
        assertEquals(Frame.Accepted(id, "v=0"), Frame.parse("""{"t":"call","id":"$id","c":"$chat","kind":"accepted","sdp":"v=0"}"""))
        assertEquals(Frame.AnsweredElsewhere(id), Frame.parse("""{"t":"call","id":"$id","c":"$chat","kind":"answered_elsewhere"}"""))
        assertEquals(Frame.Ended(id, "missed"), Frame.parse("""{"t":"call","id":"$id","c":"$chat","kind":"ended","outcome":"missed"}"""))
        assertEquals(Frame.Sdp(id, Description("answer", "v=0", 3)), Frame.parse("""{"t":"call","id":"$id","c":"$chat","kind":"sdp","type":"answer","sdp":"v=0","rev":3}"""))
        assertNull(Frame.parse("""{"t":"call","id":"$id","kind":"sdp","type":"pranswer","sdp":"v=0","rev":3}"""))
        assertNull(Frame.parse("""{"t":"call","id":"$id","kind":"accepted"}"""))
        assertNull(Frame.parse("""{"t":"sync","id":"$id"}"""))
        assertNull(Frame.parse("""{"t":"call","id":"nope","kind":"ended"}"""))
        assertNull(Frame.parse("not json"))
        assertEquals(Frame.Camera(id, true), Frame.parse("""{"t":"call","id":"$id","c":"$chat","kind":"camera","on":true}"""))
        assertNull(Frame.parse("""{"t":"call","id":"$id","c":"$chat","kind":"camera"}"""))
        assertEquals(Frame.Screen(id, true), Frame.parse("""{"t":"call","id":"$id","c":"$chat","kind":"screen","on":true}"""))
        assertEquals(Frame.Screen(id, false), Frame.parse("""{"t":"call","id":"$id","c":"$chat","kind":"screen","on":false}"""))
        assertNull(Frame.parse("""{"t":"call","id":"$id","c":"$chat","kind":"screen"}"""))
    }

    // no requirement: reading what the server sends
    @Test
    fun reads_the_call_pushes() {
        assertEquals(CallPush.Ring(id), CallPush.parse(mapOf("t" to "call", "id" to id)))
        assertEquals(CallPush.End(id, "missed"), CallPush.parse(mapOf("t" to "call-end", "id" to id, "outcome" to "missed")))
        assertNull(CallPush.parse(mapOf("t" to "call", "id" to "1/../x")))
        assertNull(CallPush.parse(mapOf("t" to "message", "id" to id)))
    }

    // Requirement: CAL-7
    @Test
    fun a_calls_length_is_written_as_the_page_writes_it() {
        assertEquals("0:07", callLength(7))
        assertEquals("3:05", callLength(185))
        assertEquals("1:02:03", callLength(3723))
    }

    // no requirement: the app and a browser in one room behave alike
    @Test
    fun a_rooms_timings_are_the_pages() {
        val room = page("rooms/room.tsx")
        assertEquals(constant(room, "ROOM_RETRY_MS"), RoomTimes.RETRY_MS)
        assertEquals(constant(room, "TALK_EVERY_MS"), RoomTimes.TALK_EVERY_MS)
        assertTrue(page("rooms/talking.ts").contains("const TALKING = ${RoomTimes.TALKING};"))
    }
}
