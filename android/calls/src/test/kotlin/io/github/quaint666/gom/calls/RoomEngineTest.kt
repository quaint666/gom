package io.github.quaint666.gom.calls

import io.github.quaint666.gom.core.rooms.AudioRoom
import io.github.quaint666.gom.core.rooms.RoomPerson
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

private const val ROOM = "0b6c7f6e-3c1a-4b8e-9d55-1f2a3b4c5d01"
private const val OTHER = "0b6c7f6e-3c1a-4b8e-9d55-1f2a3b4c5d02"
private const val GROUP = "6f1e2d3c-4b5a-4968-8776-655443322110"
private val huy = RoomPerson("aaaaaaaa-0000-4000-8000-000000000001", "Huy", null, muted = false)
private val linh = RoomPerson("aaaaaaaa-0000-4000-8000-000000000002", "Linh", null, muted = true)

private class FakeLink(val relayOnly: Boolean) : RoomLink {
    val did = mutableListOf<String>()
    override var waitingForAnswer = false
    override var connected = false
    override var onChange: () -> Unit = {}
    override val screen: Any = Any()
    var loud = false
    override suspend fun offer(restart: Boolean): String { did += if (restart) "offer restart" else "offer"; waitingForAnswer = true; return "v=0 offer" }
    override suspend fun answer(offer: String): String { did += "answer"; return "v=0 answer" }
    override suspend fun accept(answer: String) { did += "accept"; waitingForAnswer = false }
    override fun servers(list: List<IceServer>) { did += "servers" }
    override suspend fun talking() = loud
    var shared: Any? = null
    override fun share(screen: Any?, bitsPerSecond: Int) { shared = screen; did += if (screen == null) "share off" else "share $bitsPerSecond" }
    override fun close() { did += "close" }
}

private class FakeSound : RoomSound {
    val links = mutableListOf<FakeLink>()
    var muted = false
    var closed = false
    var loud = false
    override fun link(servers: List<IceServer>, relayOnly: Boolean): RoomLink = FakeLink(relayOnly).also { links += it }
    override fun mute(on: Boolean) { muted = on }
    override suspend fun talking() = loud
    var capturing = false
    override fun share(grant: ScreenGrant, ended: () -> Unit): Any? { capturing = true; return "my screen" }
    override fun unshare() { capturing = false }
    override fun close() { capturing = false; closed = true }
}

private class FakeRooms : RoomServer {
    val asked = mutableListOf<String>()
    var people = listOf(huy)
    var listed = listOf(huy)
    var joined: Reply<RoomJoin>? = null
    var joinGate: CompletableDeferred<Unit>? = null
    var blockedIds = emptySet<String>()
    var sharing: String? = null
    override suspend fun rooms(group: String): Reply<List<AudioRoom>> = Reply.Ok(listOf(AudioRoom(ROOM, "Kitchen", "me", listed, sharing)))
    override suspend fun join(room: String): Reply<RoomJoin> {
        asked += "join $room"; joinGate?.await()
        return joined ?: Reply.Ok(RoomJoin(people, listOf(IceServer(listOf("stun:s.example"))), 10_800, 30))
    }
    override suspend fun leave(room: String): Reply<Unit> { asked += "leave $room"; return Reply.Ok(Unit) }
    override suspend fun alive(room: String): Reply<Unit> { asked += "alive"; return Reply.Ok(Unit) }
    override suspend fun relay(room: String): Reply<Servers> = Reply.Ok(Servers(emptyList(), relay = false, seconds = 10_800))
    override suspend fun signal(room: String, to: String, type: String, sdp: String): Reply<Unit> { asked += "signal $to $type"; return Reply.Ok(Unit) }
    override suspend fun muted(room: String, on: Boolean): Reply<Unit> { asked += "muted $on"; return Reply.Ok(Unit) }
    var screenSaid: Reply<Unit> = Reply.Ok(Unit)
    override suspend fun screen(room: String, on: Boolean): Reply<Unit> { asked += "screen $on"; return if (on) screenSaid else Reply.Ok(Unit) }
    override suspend fun blocked(): Reply<Set<String>> = Reply.Ok(blockedIds)
}

@OptIn(ExperimentalCoroutinesApi::class)
private class Rooms(val scope: TestScope, mic: Boolean = true) {
    val server = FakeRooms()
    val sound = FakeSound()
    var inCall = false
    var opened = 0
    val engine = RoomEngine(server, { opened++; if (mic) sound else null }, scope.backgroundScope, { inCall })
    val view get() = engine.view.value
    fun join(room: String = ROOM) { engine.join(GROUP, "Family", room, "Kitchen"); scope.runCurrent() }
    fun offerFrom(person: RoomPerson, mark: String = "one", relayOnly: Boolean = false) {
        engine.frame(RoomFrame.Signal(ROOM, person.id, "offer", "v=0\na=fingerprint:$mark", relayOnly)); scope.runCurrent()
    }
}

/** The app in an audio room, as the page's is tested (`ScriptTests/rooms.test.ts`): a fake server, fake connections, virtual time. */
@OptIn(ExperimentalCoroutinesApi::class)
class RoomEngineTest {
    // Requirement: THR-21
    @Test
    fun joining_offers_to_each_person_already_there() = runTest {
        val r = Rooms(this)
        r.server.people = listOf(huy, linh)
        r.server.listed = listOf(huy, linh)
        r.join()
        assertEquals(listOf("join $ROOM", "signal ${huy.id} offer", "signal ${linh.id} offer"), r.server.asked)
        assertEquals(listOf("Huy", "Linh"), r.view!!.others.map { it.person.name })
        assertEquals(false, r.view!!.joining)
    }

    // Requirement: THR-22
    @Test
    fun someone_joining_later_is_answered() = runTest {
        val r = Rooms(this)
        r.server.people = emptyList()
        r.join()
        r.offerFrom(huy)
        assertEquals(listOf("answer"), r.sound.links[0].did)
        assertTrue("signal ${huy.id} answer" in r.server.asked)
    }

    // Requirement: THR-7
    @Test
    fun the_same_person_joining_again_gets_a_new_connection() = runTest {
        val r = Rooms(this)
        r.server.people = emptyList()
        r.join()
        r.offerFrom(huy)
        r.offerFrom(huy, mark = "two")
        assertEquals(2, r.sound.links.size)
        assertEquals("close", r.sound.links[0].did.last())
        assertEquals(1, r.view!!.others.size)
    }

    // no requirement: how the connection behaves when something goes wrong
    @Test
    fun a_connection_that_does_not_come_up_is_offered_again() = runTest {
        val r = Rooms(this)
        r.join()
        advanceTimeBy(RoomTimes.RETRY_MS + 1)
        assertEquals(listOf("offer", "offer restart"), r.sound.links[0].did)
    }

    // Requirement: THR-22
    @Test
    fun whoever_left_is_let_go() = runTest {
        val r = Rooms(this)
        r.server.people = listOf(huy, linh)
        r.server.listed = listOf(huy, linh)
        r.join()
        r.server.listed = listOf(huy)
        r.engine.frame(RoomFrame.Changed(GROUP))
        runCurrent()
        assertEquals("close", r.sound.links[1].did.last())
        assertEquals(listOf("Huy"), r.view!!.others.map { it.person.name })
    }

    // Requirement: THR-24
    @Test
    fun their_screen_is_shown_while_the_server_says_they_share() = runTest {
        val r = Rooms(this)
        r.join()
        assertNull(r.view!!.screen)
        r.server.sharing = huy.id
        r.engine.frame(RoomFrame.Changed(GROUP))
        runCurrent()
        assertEquals("Huy", r.view!!.sharer)
        assertEquals(r.sound.links[0].screen, r.view!!.screen)
        r.server.sharing = null
        r.engine.frame(RoomFrame.Changed(GROUP))
        runCurrent()
        assertNull(r.view!!.screen)
    }

    // Requirement: THR-22
    @Test
    fun mute_silences_the_microphone_and_tells_the_others() = runTest {
        val r = Rooms(this)
        r.join()
        r.engine.mute()
        runCurrent()
        assertTrue(r.sound.muted)
        assertTrue(r.view!!.muted)
        assertEquals("muted true", r.server.asked.last())
    }

    // Requirement: THR-22
    @Test
    fun whoever_is_talking_is_marked() = runTest {
        val r = Rooms(this)
        r.join()
        r.sound.links[0].loud = true
        advanceTimeBy(RoomTimes.TALK_EVERY_MS + 1)
        assertTrue(r.view!!.others[0].talking)
        assertEquals(false, r.view!!.talking)
    }

    // Requirement: THR-22
    @Test
    fun leaving_closes_every_connection_and_the_microphone() = runTest {
        val r = Rooms(this)
        r.join()
        r.engine.leave()
        runCurrent()
        assertNull(r.view)
        assertTrue(r.sound.closed)
        assertEquals("close", r.sound.links[0].did.last())
        assertEquals("leave $ROOM", r.server.asked.last())
    }

    // Requirement: THR-9
    @Test
    fun a_blocked_pair_goes_by_the_relay_and_the_one_who_blocked_is_told() = runTest {
        val r = Rooms(this)
        r.server.people = listOf(huy.copy(relayOnly = true, youBlocked = true))
        r.join()
        assertTrue(r.sound.links[0].relayOnly)
        assertTrue(r.view!!.others[0].blocked)
    }

    // Requirement: THR-9
    @Test
    fun who_blocked_is_told_when_the_blocked_one_comes_in_later() = runTest {
        val r = Rooms(this)
        r.server.people = emptyList()
        r.server.blockedIds = setOf(huy.id)
        r.join()
        r.offerFrom(huy, relayOnly = true)
        assertTrue(r.sound.links[0].relayOnly)
        assertTrue(r.view!!.others[0].blocked)
    }

    // Requirement: THR-19
    @Test
    fun during_a_call_no_room_is_joined_and_the_microphone_stays_shut() = runTest {
        val r = Rooms(this)
        r.inCall = true
        r.join()
        assertEquals(0, r.opened)
        assertEquals(emptyList<String>(), r.server.asked)
        assertEquals(RoomProblem.InCall, r.view!!.problem)
    }

    // Requirement: THR-3
    @Test
    fun a_full_room_says_so_and_lets_the_microphone_go() = runTest {
        val r = Rooms(this)
        r.server.joined = Reply.Failed("room_full", 409)
        r.join()
        assertEquals(RoomProblem.Refused("room_full"), r.view!!.problem)
        assertTrue(r.sound.closed)
        r.engine.close()
        assertNull(r.view)
    }

    // no requirement: how the connection behaves when something goes wrong
    @Test
    fun a_refused_microphone_is_said_and_nothing_is_joined() = runTest {
        val r = Rooms(this, mic = false)
        r.join()
        assertEquals(RoomProblem.NeedMic, r.view!!.problem)
        assertEquals(emptyList<String>(), r.server.asked)
    }

    // Requirement: THR-7
    @Test
    fun going_to_another_room_leaves_the_first() = runTest {
        val r = Rooms(this)
        r.join()
        r.server.joined = Reply.Failed("room_full", 409)
        r.join(OTHER)
        assertTrue("leave $ROOM" in r.server.asked)
        assertEquals("close", r.sound.links[0].did.last())
    }

    // Requirement: THR-7
    @Test
    fun taken_over_by_another_device_it_is_said_and_everything_let_go() = runTest {
        val r = Rooms(this)
        r.join()
        r.engine.frame(RoomFrame.Over(ROOM, elsewhere = true))
        runCurrent()
        assertEquals(RoomProblem.Elsewhere, r.view!!.problem)
        assertTrue(r.sound.closed)
        assertEquals(false, "leave $ROOM" in r.server.asked)
    }

    // no requirement: how the connection behaves when something goes wrong
    @Test
    fun taken_out_by_a_call_of_ones_own_the_room_just_goes() = runTest {
        val r = Rooms(this)
        r.join()
        r.inCall = true
        r.engine.frame(RoomFrame.Over(ROOM, elsewhere = false))
        runCurrent()
        assertNull(r.view)
    }

    // no requirement: how the connection behaves when something goes wrong
    @Test
    fun leaving_before_the_server_has_answered_leaves_once_it_has() = runTest {
        val r = Rooms(this)
        val gate = CompletableDeferred<Unit>()
        r.server.joinGate = gate
        r.join()
        r.engine.leave()
        gate.complete(Unit)
        runCurrent()
        assertEquals("leave $ROOM", r.server.asked.last())
        assertEquals(0, r.sound.links.size)
    }

    // Requirement: THR-24
    @Test
    fun my_screen_goes_to_everyone_once_the_server_agrees_also_to_one_who_comes_later() = runTest {
        val r = Rooms(this)
        r.join()
        assertTrue(r.view!!.shareable)

        r.engine.share(ScreenGrant(Unit))
        runCurrent()

        assertEquals("screen true", r.server.asked.last())
        assertEquals("my screen", r.sound.links[0].shared)
        assertTrue(r.view!!.sharing)
        r.server.listed = listOf(huy, linh)
        r.offerFrom(linh)
        assertEquals("my screen", r.sound.links[1].shared)

        r.engine.stopShare()
        runCurrent()
        assertEquals(listOf(null, null), r.sound.links.map { it.shared })
        assertEquals(false, r.sound.capturing)
        assertEquals("screen false", r.server.asked.last())
    }

    // Requirement: THR-24
    @Test
    fun a_screen_the_server_refuses_is_not_sent_and_the_capture_ends() = runTest {
        val r = Rooms(this)
        r.server.screenSaid = Reply.Failed("screen_taken", 409)
        r.join()

        r.engine.share(ScreenGrant(Unit))
        runCurrent()

        assertEquals(null, r.sound.links[0].shared)
        assertEquals(false, r.sound.capturing)
        assertEquals(false, r.view!!.sharing)
        assertTrue("screen false" !in r.server.asked)   // it was never ours to give up
    }

    // Requirement: THR-24
    @Test
    fun nothing_is_captured_while_someone_else_shares() = runTest {
        val r = Rooms(this)
        r.server.sharing = huy.id
        r.join()
        r.engine.frame(RoomFrame.Changed(GROUP))
        runCurrent()
        assertEquals(false, r.view!!.shareable)

        r.engine.share(ScreenGrant(Unit))
        runCurrent()

        assertEquals(false, r.sound.capturing)
        assertTrue("screen true" !in r.server.asked)
    }

    // Requirement: THR-26
    @Test
    fun leaving_the_room_ends_the_capture() = runTest {
        val r = Rooms(this)
        r.join()
        r.engine.share(ScreenGrant(Unit))
        runCurrent()

        r.engine.leave()
        runCurrent()

        assertEquals(false, r.sound.capturing)
    }
}
