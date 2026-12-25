package io.github.quaint666.gom.calls

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** The video half of a call in the app, as the page's is tested (`ScriptTests/call-video.test.ts`). */
@OptIn(ExperimentalCoroutinesApi::class)
class CallVideoEngineTest {
    private val id = "0b6c7f6e-3c1a-4b8e-9d55-1f2a3b4c5d6e"
    private val chat = "6f1e2d3c-4b5a-4968-8776-655443322110"

    private fun info(state: String = "ringing", offer: String? = "v=0 offer", video: Boolean = false, peerCamera: Boolean = false) =
        CallInfo(id, chat, state, null, "Minh", null, offer, null, null, 45, 30, video, peerCamera)

    private fun servers(video: Boolean) = Reply.Ok(Servers(listOf(IceServer(listOf("stun:s.example"))), relay = false, seconds = 10_800, video = video))

    private fun TestScope.calling(video: Boolean, possible: Boolean = true): Setup {
        val s = Setup(this)
        s.server.servers = servers(possible)
        s.server.start = Reply.Ok(info())
        s.engine.start(chat, Peer("Minh"), video)
        runCurrent()
        return s
    }

    private fun TestScope.answered(s: Setup) {
        s.engine.frame(Frame.Accepted(id, "v=0 answer"))
        runCurrent()
    }

    private val Setup.told get() = server.asked.filter { it.startsWith("camera") }
    private val Setup.filmed get() = connection.did.filter { it.startsWith("camera") }

    // Requirement: CAL-11
    @Test
    fun a_video_call_films_from_the_start_and_the_server_hears_once_they_answer() = runTest {
        val s = calling(video = true)
        assertEquals("start $chat v=0 offer1 video", s.server.asked[1])
        assertEquals(listOf("camera true"), s.filmed)
        assertEquals(emptyList<String>(), s.told)
        assertTrue(s.view!!.camera)
        answered(s)
        assertEquals(listOf("camera true"), s.told)
    }

    // Requirement: CAL-11
    @Test
    fun a_camera_goes_on_and_off_in_a_voice_call() = runTest {
        val s = calling(video = false)
        answered(s)
        assertEquals(emptyList<String>(), s.filmed)
        s.engine.camera(true)
        runCurrent()
        s.engine.camera(false)
        runCurrent()
        assertEquals(listOf("camera true", "camera false"), s.filmed)
        assertEquals(listOf("camera true", "camera false"), s.told)
    }

    // Requirement: CAL-11
    @Test
    fun without_a_video_slot_there_is_no_camera() = runTest {
        val s = calling(video = true, possible = false)
        assertEquals("start $chat v=0 offer1", s.server.asked[1])
        assertEquals(false, s.view!!.video)
        s.engine.camera(true)
        runCurrent()
        assertEquals(emptyList<String>(), s.filmed)
        assertFalse(s.view!!.camera)
    }

    // Requirement: CAL-11
    @Test
    fun a_camera_that_cannot_be_had_leaves_the_call_as_voice() = runTest {
        val s = calling(video = false)
        answered(s)
        s.connection.hasCamera = false
        s.engine.camera(true)
        runCurrent()
        assertFalse(s.view!!.camera)
        assertTrue(s.view!!.cameraRefused)
        assertEquals(emptyList<String>(), s.told)
        assertTrue(s.view!!.phase != Phase.ENDED)
    }

    // Requirement: CAL-11
    @Test
    fun answering_a_video_call_films_unless_turned_off_while_it_rang() = runTest {
        for (off in listOf(false, true)) {
            val s = Setup(this)
            s.server.servers = servers(true)
            s.server.get = Reply.Ok(info(offer = "v=0 offer video", video = true, peerCamera = true))
            s.server.accept = Reply.Ok(info(state = "active"))
            s.engine.ringing(id, chat, Peer("Minh"), 45, video = true)
            assertEquals(emptyList<String>(), s.filmed)   // nothing is filmed before the answer
            if (off) s.engine.camera(false)
            s.engine.answer()
            runCurrent()
            assertEquals(if (off) emptyList() else listOf("camera true"), s.filmed)
            assertEquals(if (off) emptyList() else listOf("camera true"), s.told)
            assertTrue(s.view!!.peerCamera)
        }
    }

    // Requirement: CAL-11
    @Test
    fun the_camera_pauses_with_the_screen_gone_and_comes_back() = runTest {
        val s = calling(video = true)
        answered(s)
        s.engine.pause(true)
        runCurrent()
        s.engine.pause(false)
        runCurrent()
        assertEquals(listOf("camera true", "camera false", "camera true"), s.filmed)
        assertEquals(listOf("camera true", "camera false", "camera true"), s.told)
        assertTrue(s.view!!.camera)
    }

    // Requirement: CAL-11
    @Test
    fun their_camera_is_heard_of_and_flipping_is_the_connections() = runTest {
        val s = calling(video = true)
        answered(s)
        s.engine.frame(Frame.Camera(id, true))
        assertTrue(s.view!!.peerCamera)
        s.engine.frame(Frame.Camera(id, false))
        assertFalse(s.view!!.peerCamera)
        s.engine.flip()
        assertEquals("flip", s.connection.did.last())
    }

    // Requirement: CAL-12
    @Test
    fun the_caller_opens_with_a_stream_for_a_screen_only_when_the_server_says_so() = runTest {
        for (screen in listOf(true, false)) {
            val s = Setup(this)
            s.server.servers = Reply.Ok(Servers(listOf(IceServer(listOf("stun:s.example"))), relay = false, seconds = 10_800, video = true, screen = screen))
            s.server.start = Reply.Ok(info())
            s.engine.start(chat, Peer("Minh"))
            runCurrent()
            assertEquals(screen, s.screen)
        }
    }

    // Requirement: CAL-12
    @Test
    fun their_shared_screen_is_heard_of() = runTest {
        val s = calling(video = false)
        answered(s)
        assertFalse(s.view!!.peerScreen)
        s.engine.frame(Frame.Screen(id, true))
        assertTrue(s.view!!.peerScreen)
        s.engine.frame(Frame.Screen(id, false))
        assertFalse(s.view!!.peerScreen)
    }

    /** A frame missed while the socket was away: the call as read says who is sharing. */
    // Requirement: CAL-12
    @Test
    fun a_resync_takes_their_shared_screen() = runTest {
        val s = calling(video = false)
        answered(s)
        for (on in listOf(true, false)) {
            s.server.get = Reply.Ok(info(state = "active").copy(peerScreen = on))
            s.engine.resync()
            runCurrent()
            assertEquals(on, s.view!!.peerScreen)
        }
    }

    // Requirement: CAL-12
    @Test
    fun answering_takes_a_screen_already_shared() = runTest {
        val s = Setup(this)
        s.server.servers = servers(true)
        s.server.get = Reply.Ok(info(offer = "v=0 offer video").copy(peerScreen = true))
        s.server.accept = Reply.Ok(info(state = "active"))
        s.engine.ringing(id, chat, Peer("Minh"), 45)
        s.engine.answer()
        runCurrent()
        assertTrue(s.view!!.peerScreen)
    }

    // Requirement: CAL-11
    @Test
    fun a_camera_taken_away_turns_off_and_can_be_asked_for_again() = runTest {
        val s = calling(video = true)
        answered(s)
        s.connection.onCameraLost()
        runCurrent()
        assertFalse(s.view!!.camera)
        assertTrue(s.view!!.cameraStopped)
        assertEquals(listOf("camera true", "camera false"), s.filmed)
        assertEquals(listOf("camera true", "camera false"), s.told)
        s.engine.camera(true)
        runCurrent()
        assertFalse(s.view!!.cameraStopped)
        assertEquals("camera true", s.told.last())
    }

    // no requirement: CAL-12 names only the shared screen as claimed again; the camera needs the same
    @Test
    fun after_a_reconnect_the_server_is_told_the_camera_is_on_again() = runTest {
        val s = calling(video = true)
        answered(s)
        s.server.get = Reply.Ok(info(state = "active"))
        s.engine.resync()
        runCurrent()
        assertEquals(listOf("camera true", "camera true"), s.told)
    }

    // Requirement: CAL-14
    @Test
    fun what_is_said_of_a_camera_that_could_not_be_had_goes_by_itself() = runTest {
        val s = calling(video = false)
        answered(s)
        s.connection.hasCamera = false
        s.engine.camera(true)
        runCurrent()
        advanceTimeBy(7_999)
        assertTrue(s.view!!.cameraRefused)
        advanceTimeBy(2)
        assertFalse(s.view!!.cameraRefused)
    }

    // Requirement: CAL-14
    @Test
    fun what_is_said_of_a_camera_that_stopped_goes_by_itself() = runTest {
        val s = calling(video = true)
        answered(s)
        s.connection.onCameraLost()
        runCurrent()
        advanceTimeBy(8_001)
        assertFalse(s.view!!.cameraStopped)
    }
}
