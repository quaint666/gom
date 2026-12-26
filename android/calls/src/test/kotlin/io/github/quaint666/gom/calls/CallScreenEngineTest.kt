package io.github.quaint666.gom.calls

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Sharing this phone's screen (section 2f), as the page's share is tested (`ScriptTests/call-screen.test.ts`). */
@OptIn(ExperimentalCoroutinesApi::class)
class CallScreenEngineTest {
    private val id = "0b6c7f6e-3c1a-4b8e-9d55-1f2a3b4c5d6e"
    private val chat = "6f1e2d3c-4b5a-4968-8776-655443322110"

    private fun info(state: String = "ringing", offer: String? = "v=0 offer") =
        CallInfo(id, chat, state, null, "Minh", null, offer, null, null, 45, 30)

    private fun TestScope.calling(screen: Boolean = true): Setup {
        val s = Setup(this)
        s.server.servers = Reply.Ok(Servers(listOf(IceServer(listOf("stun:s.example"))), relay = false, seconds = 10_800, video = true, screen = screen))
        s.server.start = Reply.Ok(info())
        s.engine.start(chat, Peer("Minh"))
        runCurrent()
        return s
    }

    private fun TestScope.connected(screen: Boolean = true): Setup {
        val s = calling(screen)
        s.engine.frame(Frame.Accepted(id, "v=0 answer"))
        s.link!!(Link.CONNECTED)
        runCurrent()
        return s
    }

    private val grant = ScreenGrant("permission")
    private val Setup.claimed get() = server.asked.filter { it.startsWith("screen") }
    private val Setup.sent get() = connection.did.filter { it == "share" || it == "unshare" }

    private fun TestScope.sharing(): Setup {
        val s = connected()
        s.engine.share(grant)
        runCurrent()
        return s
    }

    // Requirement: CAL-12
    @Test
    fun sharing_claims_first_then_sends() = runTest {
        val s = connected()
        assertEquals(true, s.view!!.screenPossible)
        s.server.screenGate = CompletableDeferred()
        s.engine.share(grant)
        runCurrent()
        assertTrue(s.view!!.sharing)          // the service needs it for its type
        assertEquals(listOf("screen true"), s.claimed)
        assertEquals(emptyList<String>(), s.sent)   // nothing goes before the server says the turn is yours
        s.server.screenGate!!.complete(Unit)
        runCurrent()
        assertEquals(listOf("share"), s.sent)
    }

    // Requirement: CAL-12
    @Test
    fun a_refused_claim_shares_nothing() = runTest {
        val s = connected()
        s.server.screen = Reply.Failed("screen_taken", 409)
        s.engine.share(grant)
        runCurrent()
        assertEquals(emptyList<String>(), s.sent)
        assertFalse(s.view!!.sharing)
        assertEquals("screen_taken", s.view!!.screenProblem)
        assertEquals(listOf("screen true"), s.claimed)
        // Their share ending takes the words away.
        s.engine.frame(Frame.Screen(id, true))
        s.engine.frame(Frame.Screen(id, false))
        assertNull(s.view!!.screenProblem)
    }

    /** No answer: the server may have heard, so the turn is given back. */
    // Requirement: CAL-12
    @Test
    fun a_claim_with_no_answer_is_taken_back() = runTest {
        val s = connected()
        s.server.screen = Reply.Failed(null)
        s.engine.share(grant)
        runCurrent()
        assertEquals(listOf("screen true", "screen false"), s.claimed)
        assertEquals("network", s.view!!.screenProblem)
        assertFalse(s.view!!.sharing)
    }

    // Requirement: CAL-12
    @Test
    fun a_capture_that_fails_gives_the_turn_back() = runTest {
        val s = connected()
        s.connection.canShare = false
        s.engine.share(grant)
        runCurrent()
        assertEquals(listOf("screen true", "screen false"), s.claimed)
        assertFalse(s.view!!.sharing)
        assertEquals("capture_failed", s.view!!.screenProblem)
    }

    // Requirement: CAL-12
    @Test
    fun no_share_while_they_share_without_a_slot_or_before_the_answer() = runTest {
        val before = calling()
        before.engine.share(grant)
        runCurrent()
        assertFalse(before.view!!.sharing)

        val without = connected(screen = false)
        assertEquals(false, without.view!!.screenPossible)
        without.engine.share(grant)
        runCurrent()
        assertFalse(without.view!!.sharing)

        val theirs = connected()
        theirs.engine.frame(Frame.Screen(id, true))
        theirs.engine.share(grant)
        runCurrent()
        assertFalse(theirs.view!!.sharing)

        for (s in listOf(before, without, theirs)) assertEquals(emptyList<String>(), s.claimed)
    }

    // Requirement: CAL-12
    @Test
    fun the_one_called_can_share_once_the_call_is_answered() = runTest {
        val s = Setup(this)
        s.server.servers = Reply.Ok(Servers(listOf(IceServer(listOf("stun:s.example"))), relay = false, seconds = 10_800, video = true, screen = true))
        s.server.get = Reply.Ok(info(offer = "v=0 offer video screen"))
        s.server.accept = Reply.Ok(info(state = "active"))
        s.engine.ringing(id, chat, Peer("Minh"), 45)
        s.engine.answer()
        runCurrent()
        assertEquals(true, s.view!!.screenPossible)
        s.engine.share(grant)
        runCurrent()
        assertTrue(s.view!!.sharing)
        assertEquals(listOf("share"), s.sent)
    }

    // Requirement: CAL-23
    @Test
    fun stopping_takes_the_track_off_and_tells_the_server() = runTest {
        val s = sharing()
        s.engine.stopShare()
        assertFalse(s.view!!.sharing)
        runCurrent()
        assertEquals(listOf("share", "unshare"), s.sent)
        assertEquals(listOf("screen true", "screen false"), s.claimed)
    }

    /** A stop before the server has answered the claim: nothing is captured, and the turn goes back. */
    // Requirement: CAL-12
    @Test
    fun a_stop_never_overtakes_the_start_before_it() = runTest {
        val s = connected()
        s.server.screenGate = CompletableDeferred()
        s.engine.share(grant)
        runCurrent()
        s.engine.stopShare()
        s.server.screenGate!!.complete(Unit)
        runCurrent()
        assertEquals(listOf("unshare"), s.sent)
        assertEquals(listOf("screen true", "screen false"), s.claimed)
        assertFalse(s.view!!.sharing)
    }

    /** The screen locked, or the status bar's chip. */
    // Requirement: CAL-23
    @Test
    fun android_ending_it_does_the_same() = runTest {
        val s = sharing()
        s.connection.onShareEnded()
        runCurrent()
        assertFalse(s.view!!.sharing)
        assertEquals(listOf("share", "unshare"), s.sent)
        assertEquals(listOf("screen true", "screen false"), s.claimed)
    }

    // Requirement: CAL-12
    @Test
    fun a_grant_after_the_call_ended_is_ignored() = runTest {
        val s = connected()
        s.engine.hangUp()
        s.engine.share(grant)
        runCurrent()
        assertEquals(emptyList<String>(), s.claimed)
        assertFalse(s.view!!.sharing)
    }

    // Requirement: CAL-23
    @Test
    fun the_end_of_the_call_ends_the_share() = runTest {
        val s = sharing()
        s.engine.frame(Frame.Ended(id, "completed"))
        assertFalse(s.view!!.sharing)
        assertEquals("close", s.connection.did.last())
    }

    /** The server may have forgotten who shares (it restarted): the claim is made again, and lost to the other side if taken. */
    // Requirement: CAL-12
    @Test
    fun a_resync_claims_again_and_stops_if_taken() = runTest {
        val s = sharing()
        s.server.get = Reply.Ok(info(state = "active"))
        s.engine.resync()
        runCurrent()
        assertEquals(listOf("screen true", "screen true"), s.claimed)
        assertTrue(s.view!!.sharing)

        s.server.screen = Reply.Failed("screen_taken", 409)
        s.engine.resync()
        runCurrent()
        assertFalse(s.view!!.sharing)
        assertEquals("screen_taken", s.view!!.screenProblem)
        assertEquals(listOf("share", "unshare"), s.sent)
    }

    // Requirement: CAL-14
    @Test
    fun why_a_share_got_no_answer_goes_by_itself() = runTest {
        val s = connected()
        s.server.screen = Reply.Failed(null)
        s.engine.share(grant)
        runCurrent()
        advanceTimeBy(8_001)
        assertNull(s.view!!.screenProblem)
    }

    // Requirement: CAL-14
    @Test
    fun why_a_capture_failed_goes_by_itself() = runTest {
        val s = connected()
        s.connection.canShare = false
        s.engine.share(grant)
        runCurrent()
        advanceTimeBy(8_001)
        assertNull(s.view!!.screenProblem)
    }

    // Requirement: CAL-14
    @Test
    fun the_turn_lost_after_a_reconnect_is_said_and_then_goes() = runTest {
        val s = sharing()
        s.server.get = Reply.Ok(info(state = "active"))
        s.server.screen = Reply.Failed("screen_taken", 409)
        s.engine.resync()
        runCurrent()
        assertEquals("screen_taken", s.view!!.screenProblem)
        advanceTimeBy(8_001)
        assertNull(s.view!!.screenProblem)
    }
}
