package io.github.quaint666.gom.calls

import io.github.quaint666.gom.core.rooms.AudioRoom
import io.github.quaint666.gom.core.rooms.RoomPerson
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/** The connection to one other person in a room, with the microphone on it. Its offers and answers carry every address. */
interface RoomLink {
    /** A new offer, or "" when there is none to send; [restart] gathers the addresses again. */
    suspend fun offer(restart: Boolean): String
    /** Takes their offer and gives this side's answer, or "". */
    suspend fun answer(offer: String): String
    suspend fun accept(answer: String)
    val waitingForAnswer: Boolean
    val connected: Boolean
    /** The picture of a screen they may share, to hand to what draws it; null until the connection has a slot for one. */
    val screen: Any?
    /** Told when [connected] may have changed. */
    var onChange: () -> Unit
    fun servers(list: List<IceServer>)
    /** Puts this phone's screen on the connection, at most [bitsPerSecond], or with null takes it off. */
    fun share(screen: Any?, bitsPerSecond: Int)
    /** Whether their voice is loud enough, now, to be somebody talking. */
    suspend fun talking(): Boolean
    fun close()
}

/** The phone's microphone for one stay in a room, and the connections that carry it. */
interface RoomSound {
    fun link(servers: List<IceServer>, relayOnly: Boolean): RoomLink?
    fun mute(on: Boolean)
    suspend fun talking(): Boolean
    /** Starts capturing this phone's screen, and its sound with it, and gives the picture; null when it cannot. */
    fun share(grant: ScreenGrant, ended: () -> Unit): Any?
    fun unshare()
    /** Ends a share too. */
    fun close()
}

/** Null when the microphone cannot be had. */
fun interface RoomMedia {
    fun open(): RoomSound?
}

interface RoomServer {
    suspend fun rooms(group: String): Reply<List<AudioRoom>>
    suspend fun join(room: String): Reply<RoomJoin>
    suspend fun leave(room: String): Reply<Unit>
    suspend fun alive(room: String): Reply<Unit>
    suspend fun relay(room: String): Reply<Servers>
    suspend fun signal(room: String, to: String, type: String, sdp: String): Reply<Unit>
    suspend fun muted(room: String, on: Boolean): Reply<Unit>
    /** Claims the one shared screen of the room, or gives it up (THR-10). */
    suspend fun screen(room: String, on: Boolean): Reply<Unit>
    /** The people you have blocked (THR-9). */
    suspend fun blocked(): Reply<Set<String>>
}

/** Why a stay in a room is over, shown until closed. */
sealed interface RoomProblem {
    data object NeedMic : RoomProblem
    data object InCall : RoomProblem
    data object Elsewhere : RoomProblem
    /** The server's error code; null when there was no answer at all. */
    data class Refused(val error: String?) : RoomProblem
}

data class RoomFace(val person: RoomPerson, val talking: Boolean = false, val connected: Boolean = false, val blocked: Boolean = false)

/** What the room's screen, bar and notification show. Null when in no room. */
data class RoomView(
    val room: String,
    val name: String,
    val group: String,
    /** The group's name. */
    val under: String,
    val others: List<RoomFace> = emptyList(),
    val muted: Boolean = false,
    val talking: Boolean = false,
    /** Until the server has let this phone in. */
    val joining: Boolean = true,
    val problem: RoomProblem? = null,
    /** Who else is sharing their screen, by name, while the server says they are; and its picture. */
    val sharer: String? = null,
    val screen: Any? = null,
    /** This phone's screen is going out, and whether it may be: nobody else's is (THR-24). */
    val sharing: Boolean = false,
    val shareable: Boolean = false,
)

/**
 * Being in one audio room, as the page's `createRooms` (`Scripts/rooms/room.tsx`) is, without its screen: the one joining offers to
 * each already there, a later one's offer is answered, and whoever is no longer listed is let go. Everything runs on [scope]'s
 * thread.
 */
class RoomEngine(
    private val server: RoomServer,
    private val media: RoomMedia,
    private val scope: CoroutineScope,
    private val inCall: () -> Boolean,
) {
    private val state = MutableStateFlow<RoomView?>(null)
    val view: StateFlow<RoomView?> = state

    private class Member(var person: RoomPerson, val link: RoomLink, val mine: Boolean, val born: Int) {
        var talking = false
        var blocked = false
        /** Their certificate's mark: another one is them joining again, on a new connection. */
        var mark: String? = null
        var retry: Job? = null
        /** Offers and answers are taken one after another. */
        val turn = Mutex()
    }

    private class Stay(var view: RoomView) {
        var sound: RoomSound? = null
        var servers: List<IceServer>? = null
        val waiting = mutableListOf<RoomFrame.Signal>()
        val members = LinkedHashMap<String, Member>()
        var blocked = setOf<String>()
        var listed = emptyList<RoomPerson>()
        /** Who is sharing, as the server says. */
        var sharing: String? = null
        /** This phone's screen, once the server has said that the turn is its own. */
        var mine: Any? = null
        val jobs = mutableListOf<Job>()
    }

    private var cur: Stay? = null
    private var asked = 0

    private fun live(c: Stay?): Boolean = c != null && c === cur && c.view.problem == null

    private fun show(c: Stay) {
        if (c !== cur) return
        val sharer = c.sharing?.let { c.members[it] }?.takeIf { it.link.screen != null }
        c.view = c.view.copy(others = c.members.values.map { RoomFace(it.person, it.talking, it.link.connected, it.blocked) },
            sharer = sharer?.person?.name, screen = sharer?.link?.screen,
            shareable = !c.view.joining && c.view.problem == null && !c.view.sharing && c.sharing == null)
        state.value = c.view
    }

    private fun drop(m: Member) {
        m.retry?.cancel()
        m.link.close()
    }

    private fun release(c: Stay) {
        for (j in c.jobs) j.cancel()
        c.jobs.clear()
        for (m in c.members.values) drop(m)
        c.members.clear()
        c.sound?.close()
        c.sound = null
        c.mine = null
        c.view = c.view.copy(sharing = false)
    }

    /** The upload is shared out between those who watch. */
    private fun feed(c: Stay) {
        val screen = c.mine ?: return
        for (m in c.members.values) m.link.share(screen, CallProtocol.SCREEN_MAX_BITRATE / c.members.size)
    }

    /** This phone's screen, with Android's leave already taken: captured, and sent once the server agrees (THR-24). */
    fun share(grant: ScreenGrant) {
        val c = cur ?: return
        if (!live(c) || c.view.joining || c.view.sharing || c.sharing != null) return
        val screen = c.sound?.share(grant) { scope.launch { if (c === cur) stopShare() } } ?: return
        c.view = c.view.copy(sharing = true)
        show(c)
        c.jobs += scope.launch {
            val said = server.screen(c.view.room, true)
            if (!live(c) || !c.view.sharing) return@launch
            if (said is Reply.Failed) { unshare(c); return@launch }
            c.mine = screen
            feed(c)
        }
    }

    private fun unshare(c: Stay) {
        for (m in c.members.values) m.link.share(null, 0)
        c.mine = null
        c.sound?.unshare()
        c.view = c.view.copy(sharing = false)
        show(c)
    }

    fun stopShare() {
        val c = cur ?: return
        if (!live(c) || !c.view.sharing) return
        unshare(c)
        scope.launch { server.screen(c.view.room, false) }
    }

    /** Out of the room: a problem stays on the screen until closed. */
    private fun end(c: Stay, problem: RoomProblem?) {
        if (c !== cur) return
        release(c)
        if (problem == null) { cur = null; state.value = null; return }
        c.view = c.view.copy(problem = problem, talking = false)
        show(c)
    }

    fun leave() {
        val c = cur ?: return
        val joined = c.servers != null
        val room = c.view.room
        end(c, null)
        if (joined) scope.launch { server.leave(room) }
    }

    /** Goes into the room; already in it, nothing changes. */
    fun join(group: String, under: String, room: String, name: String) {
        val before = cur
        if (live(before) && before!!.view.room == room) return
        if (before != null) leave()   // said here, so a second room that will not have us does not leave us listed in the first
        val c = Stay(RoomView(room, name, group, under))
        cur = c
        if (inCall()) { end(c, RoomProblem.InCall); return }
        state.value = c.view
        c.jobs += scope.launch { enter(c) }
    }

    private suspend fun enter(c: Stay) {
        val sound = media.open() ?: return end(c, RoomProblem.NeedMic)
        c.sound = sound
        if (c.view.muted) sound.mute(true)
        val room = c.view.room
        // Asked in a scope of its own: leaving meanwhile must still hear the answer, to take the place back.
        val asking = scope.launch {
            val joined = server.join(room)
            if (!live(c)) {
                if (joined is Reply.Ok && cur?.view?.room != room) server.leave(room)
                return@launch
            }
            when (joined) {
                is Reply.Failed -> end(c, RoomProblem.Refused(joined.error))
                is Reply.Ok -> entered(c, joined.data)
            }
        }
        asking.join()
    }

    private suspend fun entered(c: Stay, join: RoomJoin) {
        c.servers = join.iceServers
        (server.blocked() as? Reply.Ok)?.let { c.blocked = it.data }
        if (!live(c)) return
        for (person in join.people) {
            val m = member(c, person, offers = true) ?: continue
            if (person.youBlocked) m.blocked = true
            offer(c, m, again = false)
        }
        c.sharing = join.sharing
        for (f in c.waiting.toList()) signal(c, f)
        c.waiting.clear()
        c.view = c.view.copy(joining = false)
        show(c)
        keep(c, join.aliveSeconds)
        renew(c, join.seconds)
        look(c)
        changed(c.view.group)
    }

    private fun member(c: Stay, person: RoomPerson, offers: Boolean, relayOnly: Boolean = person.relayOnly): Member? {
        val link = c.sound?.link(c.servers!!, relayOnly) ?: return null
        val m = Member(person, link, offers, asked)
        m.blocked = person.id in c.blocked
        link.onChange = { scope.launch { show(c) } }
        c.members[person.id] = m
        feed(c)
        return m
    }

    private fun mine(c: Stay, m: Member) = live(c) && c.members[m.person.id] === m

    private fun then(c: Stay, m: Member, step: suspend () -> Unit) {
        c.jobs += scope.launch { m.turn.withLock { if (mine(c, m)) step() } }
    }

    /** Offers, and offers again (gathering anew) until the connection is up; an up one is looked at now and then. */
    private fun offer(c: Stay, m: Member, again: Boolean) {
        m.retry?.cancel()
        m.retry = scope.launch {
            delay(RoomTimes.RETRY_MS)
            while (mine(c, m) && m.link.connected) delay(RoomTimes.RETRY_MS)
            if (mine(c, m)) offer(c, m, again = true)
        }.also { c.jobs += it }
        then(c, m) {
            val sdp = m.link.offer(again)
            if (sdp.isNotEmpty() && mine(c, m)) server.signal(c.view.room, m.person.id, "offer", sdp)
        }
    }

    private fun signal(c: Stay, f: RoomFrame.Signal) {
        var m = c.members[f.from]
        if (f.type == "answer") {
            val known = m?.takeIf { it.mine } ?: return
            then(c, known) {
                if (!known.link.waitingForAnswer) return@then
                known.mark = fingerprint(f.sdp)
                known.link.accept(f.sdp)
            }
            return
        }
        val mark = fingerprint(f.sdp)
        // An offer from someone we offer to, or with another certificate, is them coming in again: their old connection is of no use.
        if (m != null && (m.mine || (m.mark != null && m.mark != mark))) { drop(m); c.members.remove(f.from); m = null }
        val known = c.listed.firstOrNull { it.id == f.from }
        val them = m ?: member(c, known ?: RoomPerson(f.from, "", null, muted = false), offers = false, relayOnly = f.relayOnly) ?: return
        them.mark = mark
        then(c, them) {
            val sdp = them.link.answer(f.sdp)
            if (sdp.isNotEmpty() && mine(c, them)) server.signal(c.view.room, them.person.id, "answer", sdp)
            show(c)   // the answer is what brings their screen's slot
        }
        show(c)
        if (known == null) changed(c.view.group)
    }

    fun frame(f: RoomFrame) {
        if (f is RoomFrame.Changed) { changed(f.group); return }
        val c = cur
        if (!live(c)) return
        c!!
        when (f) {
            // Taken out by a call of one's own (THR-19): the call's screen says enough.
            is RoomFrame.Over -> if (f.room == c.view.room) end(c, if (f.elsewhere) RoomProblem.Elsewhere else if (inCall()) null else RoomProblem.Refused("not_in_room"))
            is RoomFrame.Signal -> if (f.room == c.view.room) { if (c.servers == null) c.waiting += f else signal(c, f) }
            is RoomFrame.Changed -> Unit
        }
    }

    /** Names, pictures and muted microphones as the server has them; whoever is no longer listed is let go. */
    private fun changed(group: String) {
        val c = cur
        if (!live(c) || c!!.view.group != group) return
        val at = ++asked
        c.jobs += scope.launch {
            val rooms = (server.rooms(group) as? Reply.Ok)?.data ?: return@launch
            val room = rooms.firstOrNull { it.id == c.view.room } ?: return@launch
            if (!live(c)) return@launch
            c.listed = room.people
            c.sharing = room.sharing
            c.view = c.view.copy(name = room.name)
            for (m in c.members.values.toList()) {
                val who = room.people.firstOrNull { it.id == m.person.id }
                if (who != null) m.person = m.person.copy(name = who.name, avatar = who.avatar, muted = who.muted)
                else if (m.born < at) { drop(m); c.members.remove(m.person.id) }
            }
            show(c)
        }
    }

    fun mute() {
        val c = cur ?: return
        if (!live(c)) return
        val on = !c.view.muted
        c.view = c.view.copy(muted = on, talking = c.view.talking && !on)
        c.sound?.mute(on)
        show(c)
        if (c.servers != null) scope.launch { server.muted(c.view.room, on) }
    }

    /** The socket came back: what a room missed meanwhile. */
    fun resync() {
        val c = cur
        if (!live(c) || c!!.servers == null) return
        changed(c.view.group)
        c.jobs += scope.launch { still(c) }
        // The server may have forgotten who is sharing: says so again.
        if (c.view.sharing) c.jobs += scope.launch {
            val said = server.screen(c.view.room, true)
            if (live(c) && said is Reply.Failed && said.error == "screen_taken") unshare(c)
        }
    }

    /** Closes the screen of a room that is over. */
    fun close() {
        val c = cur ?: return
        if (c.view.problem != null) end(c, null)
    }

    private suspend fun still(c: Stay) {
        val said = server.alive(c.view.room)
        if (said is Reply.Failed && said.error == "not_in_room" && live(c)) end(c, RoomProblem.Refused(said.error))
    }

    private fun keep(c: Stay, seconds: Long) {
        c.jobs += scope.launch { while (true) { delay(maxOf(1, seconds) * 1000); still(c) } }
    }

    /** Fresh relay logins before the old ones run out, then every connection this side offers on is made again with them. */
    private fun renew(c: Stay, seconds: Long) {
        c.jobs += scope.launch {
            var good = seconds
            while (true) {
                delay(CallProtocol.renewAfterMs(good))
                val fresh = (server.relay(c.view.room) as? Reply.Ok)?.data
                if (fresh == null) { delay(CallProtocol.RENEW_RETRY_MS); good = 0; continue }
                c.servers = fresh.iceServers
                for (m in c.members.values) { m.link.servers(fresh.iceServers); if (m.mine) offer(c, m, again = true) }
                good = fresh.seconds
            }
        }
    }

    private fun look(c: Stay) {
        c.jobs += scope.launch {
            while (true) {
                delay(RoomTimes.TALK_EVERY_MS)
                var changed = false
                val talking = !c.view.muted && c.sound?.talking() == true
                if (talking != c.view.talking) { c.view = c.view.copy(talking = talking); changed = true }
                for (m in c.members.values.toList()) {
                    val loud = !m.person.muted && m.link.talking()
                    if (loud != m.talking) { m.talking = loud; changed = true }
                }
                if (changed) show(c)
            }
        }
    }

    private fun fingerprint(sdp: String): String? = sdp.lineSequence().firstOrNull { it.startsWith("a=fingerprint:") }?.trim()
}
