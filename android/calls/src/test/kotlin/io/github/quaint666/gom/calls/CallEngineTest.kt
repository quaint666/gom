package io.github.quaint666.gom.calls

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.cancel
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The app's calls, as the page's are tested (`ScriptTests/calls.test.ts`): a fake server, a fake connection, and virtual time. */
@OptIn(ExperimentalCoroutinesApi::class)
class CallEngineTest {
    private val id = "0b6c7f6e-3c1a-4b8e-9d55-1f2a3b4c5d6e"
    private val chat = "6f1e2d3c-4b5a-4968-8776-655443322110"
    private val stun = listOf(IceServer(listOf("stun:s.example")))

    private fun info(state: String = "ringing", offer: String? = "v=0 offer", answer: String? = null, outcome: String? = null, sdp: Description? = null) =
        CallInfo(id, chat, state, outcome, "Minh", null, offer, answer, sdp, 45, 30)

    // Requirement: CAL-30
    @Test
    fun calling_asks_for_servers_offers_every_address_and_rings_until_answered() = runTest {
        val s = Setup(this)
        s.server.start = Reply.Ok(info())
        s.engine.start(chat, Peer("Minh"))
        assertEquals(Phase.OUTGOING, s.view!!.phase)
        runCurrent()
        assertEquals(listOf("servers $chat", "start $chat v=0 offer1"), s.server.asked)
        assertEquals(id, s.view!!.id)
        assertTrue(s.view!!.ringing)

        s.engine.frame(Frame.Accepted(id, "v=0 answer"))
        runCurrent()
        assertEquals(Phase.CONNECTING, s.view!!.phase)
        assertEquals(listOf("offer", "took v=0 answer"), s.connection.did)

        advanceTimeBy(1_000)
        s.link!!(Link.CONNECTED)
        runCurrent()
        assertEquals(Phase.ACTIVE, s.view!!.phase)
        assertEquals(1_000L, s.view!!.connectedAt)
        advanceTimeBy(30_001)
        assertTrue("still here every 30 s", "alive" in s.server.asked)
    }

    // Requirement: CAL-10
    @Test
    fun a_first_offer_or_answer_with_no_addresses_is_never_sent() = runTest {
        val s = Setup(this)
        s.connection.noAddresses = true
        s.engine.start(chat, Peer("Minh"))
        runCurrent()
        assertEquals(listOf("servers $chat"), s.server.asked)
        assertEquals(Ending.Failed, s.view!!.ending)

        val d = Setup(this)
        d.connection.noAddresses = true
        d.server.get = Reply.Ok(info())
        d.engine.ringing(id, chat, Peer("Minh"), 45)
        d.engine.answer()
        runCurrent()
        assertEquals(listOf("servers $id", "get"), d.server.asked)   // not declined either: another device may still answer
        assertEquals(Ending.Failed, d.view!!.ending)
    }

    // Requirement: CAL-25
    @Test
    fun a_refused_call_or_no_microphone_stays_until_closed() = runTest {
        val s = Setup(this)
        s.server.start = Reply.Failed("cannot_take_calls", 409)
        s.engine.start(chat, Peer("Minh"))
        runCurrent()
        advanceTimeBy(10_000)
        assertEquals(Ending.Refused("cannot_take_calls"), s.view!!.ending)
        s.engine.close()
        assertNull(s.view)

        val m = Setup(this, mic = false)
        m.engine.start(chat, Peer("Minh"))
        runCurrent()
        assertEquals(Ending.NeedMic, m.view!!.ending)
    }

    // Requirement: CAL-30
    @Test
    fun giving_up_before_the_server_answers_hangs_up_once_it_does() = runTest {
        val s = Setup(this)
        s.server.start = Reply.Ok(info())
        s.server.startGate = CompletableDeferred()
        s.engine.start(chat, Peer("Minh"))
        runCurrent()
        s.engine.hangUp()
        assertEquals(Ending.Ended, s.view!!.ending)
        s.server.startGate!!.complete(Unit)
        runCurrent()
        assertEquals("hangup $id", s.server.asked.last())
        advanceTimeBy(CallProtocol.ENDED_MS + 1)
        assertNull(s.view)

        val early = Setup(this)
        early.engine.start(chat, Peer("Minh"))
        early.engine.hangUp()
        runCurrent()
        assertEquals(listOf("servers $chat"), early.server.asked)   // given up before it was made: never sent
    }

    // Requirement: CAL-30
    @Test
    fun a_call_given_up_is_hung_up_even_when_the_service_has_stopped_by_then() = runTest {
        val s = Setup(this)
        s.server.start = Reply.Ok(info())
        s.server.startGate = CompletableDeferred()
        s.engine.start(chat, Peer("Minh"))
        runCurrent()
        s.engine.hangUp()
        backgroundScope.cancel()   // the service's scope
        runCurrent()
        s.server.startGate!!.complete(Unit)
        runCurrent()
        assertEquals("hangup $id", s.server.asked.last())
    }

    // Requirement: CAL-30
    @Test
    fun an_end_heard_before_the_call_had_its_id_is_kept_for_it() = runTest {
        val s = Setup(this)
        s.server.start = Reply.Ok(info())
        s.engine.start(chat, Peer("Minh"))
        s.engine.frame(Frame.Ended(id, "declined"))
        runCurrent()
        assertEquals(Ending.DeclinedByThem, s.view!!.ending)
    }

    // Requirement: CAL-30
    @Test
    fun answering_takes_the_offer_and_sends_every_address_back() = runTest {
        val s = Setup(this)
        s.server.get = Reply.Ok(info())
        s.server.accept = Reply.Ok(info(state = "active"))
        s.engine.ringing(id, chat, Peer("Minh"), 45)
        s.engine.ringing("another", chat, Peer("Lan"), 45)   // a second call while this one rings: the server made it busy
        assertEquals(Phase.INCOMING, s.view!!.phase)
        assertEquals(id, s.view!!.id)
        s.engine.answer()
        runCurrent()
        assertEquals(listOf("servers $id", "get", "accept v=0 answer"), s.server.asked)
        assertEquals(listOf("answer to v=0 offer"), s.connection.did)
        assertEquals(Phase.CONNECTING, s.view!!.phase)
    }

    // Requirement: CAL-2
    @Test
    fun answered_on_another_device_first_or_declined_here() = runTest {
        val s = Setup(this)
        s.server.get = Reply.Ok(info())
        s.server.accept = Reply.Failed("call_answered", 409)
        s.engine.ringing(id, chat, Peer("Minh"), 45)
        s.engine.answer()
        runCurrent()
        assertEquals(Ending.AnsweredElsewhere, s.view!!.ending)

        val d = Setup(this)
        d.engine.ringing(id, chat, Peer("Minh"), 45)
        d.engine.hangUp()
        runCurrent()
        assertNull(d.view)   // the person called hears nothing more of a call they declined
        assertEquals(listOf("decline"), d.server.asked)
    }

    // Requirement: CAL-6
    @Test
    fun answered_but_never_connected_is_given_up_after_30_s_by_either_side() = runTest {
        for (mine in listOf(true, false)) {
            val s = Setup(this)
            if (mine) {
                s.server.start = Reply.Ok(info())
                s.engine.start(chat, Peer("Minh"))
                runCurrent()
                s.engine.frame(Frame.Accepted(id, "v=0 answer"))
            } else {
                s.server.get = Reply.Ok(info())
                s.server.accept = Reply.Ok(info(state = "active"))
                s.engine.ringing(id, chat, Peer("Minh"), 45)
                s.engine.answer()
            }
            runCurrent()
            advanceTimeBy(CallProtocol.CONNECT_MS - 1)
            assertEquals(Phase.CONNECTING, s.view!!.phase)
            assertTrue("hangup $id" !in s.server.asked)
            advanceTimeBy(2)
            assertEquals(Ending.Failed, s.view!!.ending)
            assertTrue("hangup $id" in s.server.asked)
            assertTrue("close" in s.connection.did)
        }
    }

    // Requirement: CAL-6
    @Test
    fun a_call_that_connects_in_time_is_not_given_up_later() = runTest {
        val s = inCall(mine = true)
        advanceTimeBy(CallProtocol.CONNECT_MS * 2)
        assertEquals(Phase.ACTIVE, s.view!!.phase)
        assertTrue("hangup $id" !in s.server.asked)
    }

    // no requirement: the server keeps one call per start (CAL-28); no line says the app asks again
    @Test
    fun a_start_whose_reply_is_lost_is_sent_once_more() = runTest {
        val s = Setup(this)
        s.server.start = Reply.Ok(info())
        s.server.startLost = 1
        s.engine.start(chat, Peer("Minh"))
        runCurrent()
        assertEquals(2, s.server.asked.count { it.startsWith("start ") })
        assertTrue(s.view!!.ringing)
    }

    // no requirement: no line says what the app does when its answer may not have arrived
    @Test
    fun an_answer_whose_reply_is_lost_hangs_up() = runTest {
        val s = Setup(this)
        s.server.get = Reply.Ok(info())
        s.server.accept = Reply.Failed(null)
        s.engine.ringing(id, chat, Peer("Minh"), 45)
        s.engine.answer()
        runCurrent()
        assertTrue("hangup $id" in s.server.asked)
    }

    // no requirement: CAL-3 gives the second the first call's id; no line says what the app does with it
    @Test
    fun calling_someone_who_is_calling_shows_their_call_ringing() = runTest {
        val s = Setup(this)
        s.server.start = Reply.Failed("call_waiting", 409, id)
        s.server.get = Reply.Ok(info())
        s.engine.start(chat, Peer("Minh"))
        runCurrent()
        assertEquals(Phase.INCOMING, s.view!!.phase)
        assertEquals(id, s.view!!.id)
    }

    // no requirement: the server counts mid-call offers in memory, from 1 again after a restart
    @Test
    fun after_a_restart_a_lower_numbered_offer_is_still_answered() = runTest {
        val s = inCall(mine = false)
        s.engine.frame(Frame.Sdp(id, Description("offer", "v=0 second", 2)))
        runCurrent()
        s.server.get = Reply.Ok(info(state = "active"))
        s.engine.resync()
        runCurrent()
        s.engine.frame(Frame.Sdp(id, Description("offer", "v=0 first again", 1)))
        runCurrent()
        assertEquals("answer to v=0 first again", s.connection.did.last())
    }

    /** A call in progress: [mine] says who called. */
    private suspend fun TestScope.inCall(mine: Boolean): Setup {
        val s = Setup(this)
        if (mine) {
            s.server.start = Reply.Ok(info())
            s.engine.start(chat, Peer("Minh"))
            runCurrent()
            s.engine.frame(Frame.Accepted(id, "v=0 answer"))
        } else {
            s.server.get = Reply.Ok(info())
            s.server.accept = Reply.Ok(info(state = "active"))
            s.engine.ringing(id, chat, Peer("Minh"), 45)
            s.engine.answer()
        }
        runCurrent()
        s.link!!(Link.CONNECTED)
        runCurrent()
        s.server.asked.clear()
        s.connection.did.clear()
        s.connection.waitingForAnswer = false
        return s
    }

    // Requirement: CAL-6
    @Test
    fun a_lost_connection_is_restarted_by_the_caller_and_given_up_after_a_minute() = runTest {
        val s = inCall(mine = true)
        s.link!!(Link.DOWN)
        runCurrent()
        assertTrue(s.view!!.downSince != null)
        advanceTimeBy(CallProtocol.RECONNECT_AFTER_MS + 1)
        assertEquals(listOf("offer restart"), s.connection.did)
        assertEquals("sdp offer v=0 offer2", s.server.asked.last())
        // Sent: its answer is waited for before another is made.
        advanceTimeBy(2 * CallProtocol.RECONNECT_EVERY_MS)
        assertEquals(1, s.connection.did.count { it == "offer restart" })
        advanceTimeBy(CallProtocol.RECONNECT_EVERY_MS)
        assertEquals(2, s.connection.did.count { it == "offer restart" })
        advanceTimeBy(CallProtocol.GIVE_UP_MS - 3 * CallProtocol.RECONNECT_EVERY_MS)   // the check at 62 s, the first past 60 s
        assertEquals(Ending.Failed, s.view!!.ending)
        assertTrue("hangup $id" in s.server.asked)
    }

    // Requirement: CAL-14
    @Test
    fun an_offer_that_could_not_be_sent_is_made_again_at_the_next_check() = runTest {
        val s = inCall(mine = true)
        s.server.sdpFails = 1
        s.link!!(Link.DOWN)
        advanceTimeBy(CallProtocol.RECONNECT_AFTER_MS + 1)
        advanceTimeBy(CallProtocol.RECONNECT_EVERY_MS)
        assertEquals(2, s.connection.did.count { it == "offer restart" })
    }

    // Requirement: CAL-14
    @Test
    fun an_offer_that_never_left_is_still_sent_once_this_side_is_connected_again() = runTest {
        val s = inCall(mine = true)
        s.server.sdpFails = 1
        s.link!!(Link.DOWN)
        advanceTimeBy(CallProtocol.RECONNECT_AFTER_MS + 1)
        s.link!!(Link.CONNECTED)
        advanceTimeBy(CallProtocol.RECONNECT_EVERY_MS + 1)
        assertEquals(2, s.connection.did.count { it == "offer restart" })
    }

    // Requirement: CAL-6
    @Test
    fun the_person_called_never_restarts_but_answers_the_callers_newest_offer() = runTest {
        val s = inCall(mine = false)
        s.link!!(Link.DOWN)
        advanceTimeBy(CallProtocol.RECONNECT_AFTER_MS + CallProtocol.RECONNECT_EVERY_MS)
        assertTrue(s.connection.did.none { it.startsWith("offer") })
        s.engine.frame(Frame.Sdp(id, Description("offer", "v=0 again", 2)))
        s.engine.frame(Frame.Sdp(id, Description("offer", "v=0 older", 1)))
        runCurrent()
        assertEquals(listOf("answer to v=0 again"), s.connection.did)
        assertEquals(listOf("sdp answer v=0 answer"), s.server.asked.filter { it.startsWith("sdp") })
        s.link!!(Link.CONNECTED)
        runCurrent()
        assertNull(s.view!!.downSince)
    }

    // Requirement: CAL-17
    @Test
    fun logins_are_renewed_before_they_run_out_and_the_caller_then_restarts() = runTest {
        val s = inCall(mine = true)
        advanceTimeBy(CallProtocol.renewAfterMs(10_800) + 1)
        assertTrue("servers $id" in s.server.asked)
        assertEquals("servers 1", s.connection.did.first())
        advanceTimeBy((45 + CallProtocol.RESTART_AFTER_RING_S) * 1000)
        assertTrue("offer restart" in s.connection.did)
    }

    // Requirement: CAL-7
    @Test
    fun the_call_ends_for_both_with_how_long_it_lasted() = runTest {
        val s = inCall(mine = false)
        advanceTimeBy(65_000)
        s.engine.frame(Frame.Ended(id, "completed"))
        assertEquals(Ending.Talked(65), s.view!!.ending)
        assertTrue("close" in s.connection.did)
    }

    // Requirement: CAL-30
    @Test
    fun the_server_saying_the_call_is_over_ends_it_here() = runTest {
        val s = inCall(mine = true)
        s.server.alive = Reply.Failed("call_ended", 409)
        advanceTimeBy(30_001)
        assertTrue(s.view!!.ending is Ending.Talked)
    }

    // Requirement: CAL-30
    @Test
    fun back_on_the_socket_it_asks_what_it_missed() = runTest {
        val s = Setup(this)
        s.server.start = Reply.Ok(info())
        s.engine.start(chat, Peer("Minh"))
        runCurrent()
        s.server.get = Reply.Ok(info(state = "active", offer = null, answer = "v=0 missed answer"))
        s.engine.resync()
        runCurrent()
        assertEquals(Phase.CONNECTING, s.view!!.phase)
        assertTrue("took v=0 missed answer" in s.connection.did)

        s.server.get = Reply.Ok(info(state = "ended", outcome = "completed"))
        s.engine.resync()
        runCurrent()
        assertEquals(Phase.ENDED, s.view!!.phase)
    }

    // Requirement: CAL-31
    @Test
    fun muting_mutes_the_microphone() = runTest {
        val s = inCall(mine = true)
        s.engine.mute(true)
        assertEquals(listOf("mute true"), s.connection.did)
        assertTrue(s.view!!.muted)
    }

    // Requirement: CAL-31
    @Test
    fun an_ended_call_gives_way_to_calling_back_but_a_call_in_progress_does_not() = runTest {
        val s = inCall(mine = true)
        s.engine.start(chat, Peer("Lan"))
        assertEquals("Minh", s.view!!.peer.name)   // in a call: a second one is not started
        s.engine.frame(Frame.Ended(id, "completed"))
        s.engine.start(chat, Peer("Minh"))
        assertEquals(Phase.OUTGOING, s.view!!.phase)
        assertNull(s.view!!.ending)
    }

    /** The turn button is there only for their shared screen (section 2f). */
    // Requirement: CAL-24
    @Test
    fun turnable_only_while_their_screen_is_shared() {
        fun view(phase: Phase, peerScreen: Boolean) = CallView(id, chat, Peer("Minh"), mine = true, phase = phase, peerScreen = peerScreen)
        assertTrue(view(Phase.ACTIVE, peerScreen = true).turnable)
        assertFalse(view(Phase.ACTIVE, peerScreen = false).turnable)
        assertFalse(view(Phase.ENDED, peerScreen = true).turnable)
    }

    // Requirement: CAL-2
    @Test
    fun a_ring_that_hears_nothing_more_stops_by_itself() = runTest {
        val s = Setup(this)
        s.engine.ringing(id, chat, Peer("Minh"), 45)
        advanceTimeBy(45_000 + CallProtocol.RING_SLACK_MS - 1)
        runCurrent()
        assertEquals(Phase.INCOMING, s.view!!.phase)
        advanceTimeBy(2)
        runCurrent()
        assertNull(s.view)
        assertEquals(5_000L, CallProtocol.RING_SLACK_MS)
    }

    // Requirement: CAL-21
    @Test
    fun a_call_that_ended_before_it_was_shown_never_rings() = runTest {
        val s = Setup(this)
        s.engine.ended(id, "missed")
        assertFalse(s.engine.ringing(id, chat, Peer("Minh"), 45))
        assertNull(s.view)
    }

    // Requirement: CAL-36
    @Test
    fun a_new_call_rings_while_the_screen_of_a_failed_one_is_still_up() = runTest {
        val s = Setup(this, mic = false)
        s.engine.start(chat, Peer("Minh"))
        runCurrent()
        assertEquals(Ending.NeedMic, s.view!!.ending)
        assertTrue(s.engine.ringing(id, chat, Peer("Minh"), 45))
        assertEquals(Phase.INCOMING, s.view!!.phase)
        assertEquals(id, s.view!!.id)
    }

    // Requirement: CAL-37
    @Test
    fun a_tap_or_an_end_before_the_call_is_shown_is_kept() {
        val ring = PendingRing()
        assertFalse(ring.answer())
        ring.start(id)
        assertTrue(ring.answer())
        assertEquals(true, ring.take(id))
        assertNull(ring.take(id))

        ring.start(id)
        assertEquals(id, ring.decline())
        assertNull(ring.take(id))
        assertNull(ring.decline())

        ring.start(id)
        assertFalse(ring.ended("another"))
        assertTrue(ring.ended(id))
        assertNull(ring.take(id))

        ring.start(id)
        assertEquals(false, ring.take(id))
    }

    // Requirement: CAL-31
    @Test
    fun mute_tapped_before_the_connection_exists_still_silences_it() = runTest {
        val s = Setup(this)
        s.server.start = Reply.Ok(info())
        s.engine.start(chat, Peer("Minh"))
        s.engine.mute(true)
        runCurrent()
        assertTrue(s.view!!.muted)
        assertTrue("mute true" in s.connection.did)

        val d = Setup(this)
        d.server.get = Reply.Ok(info())
        d.server.accept = Reply.Ok(info(state = "active"))
        d.engine.ringing(id, chat, Peer("Minh"), 45)
        d.engine.answer()
        d.engine.mute(true)
        runCurrent()
        assertTrue("mute true" in d.connection.did)
    }

    // Requirement: CAL-30
    @Test
    fun a_ringing_call_that_cannot_be_read_is_asked_for_again() = runTest {
        val s = Setup(this)
        s.server.get = Reply.Ok(info())
        s.server.getFails = 2
        assertEquals(id, s.server.readRinging(id) { true }!!.id)
        assertEquals(listOf("get", "get", "get"), s.server.asked)
    }

    // Requirement: CAL-30
    @Test
    fun asking_stops_when_the_call_is_refused_no_longer_wanted_or_has_rung_out() = runTest {
        val gone = Setup(this)
        gone.server.get = Reply.Failed("not_found", 404)
        assertNull(gone.server.readRinging(id) { true })
        assertEquals(listOf("get"), gone.server.asked)

        val declined = Setup(this)
        assertNull(declined.server.readRinging(id) { false })
        assertEquals(emptyList<String>(), declined.server.asked)

        val offline = Setup(this)
        offline.server.getFails = Int.MAX_VALUE
        val before = testScheduler.currentTime
        assertNull(offline.server.readRinging(id) { true })
        assertEquals(CallProtocol.RING_UNREAD_MS, testScheduler.currentTime - before)
        assertEquals(45_000L, CallProtocol.RING_UNREAD_MS)
    }
}
