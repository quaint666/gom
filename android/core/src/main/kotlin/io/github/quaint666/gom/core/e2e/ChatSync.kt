package io.github.quaint666.gom.core.e2e

import java.util.concurrent.ConcurrentHashMap

/** A person as the MLS library's own checks judge their devices: the pinned key, the ones before it, and the devices still live. */
class MlsPerson(val userId: String, val accountKey: String, val earlierKeys: List<String>, val liveDevices: List<String>,
    /** A verified person's changed key, which a group's list may already name. */
    val waitingKey: String? = null)

class MlsChat(val id: String, val people: List<MlsPerson>, val group: Boolean = false)

/** One person of a group's member list: under which account key (null: none yet), and the first key number they may read. */
data class ListEntry(val key: String?, val first: Long)

/** A group's signed member list; [base] is what its key numbers count on from. */
data class KeyList(val base: Long, val people: Map<String, ListEntry>)

/** A start again that came after what this device held: its number, and whose device made it where that is known. */
data class Restart(val number: Long, val by: String?)

/** What was last held of a chat's keys, by which keys taken in their place are judged (E2E-89). */
data class Held(val list: KeyList?, val restart: Restart?)

class MlsMember(val index: Long, val leaf: Leaf)

/** The group another device's step leads to, and whose device made the step (E2E-90). */
class MlsApplied(val state: ByteArray, val by: String)

/**
 * From key number [number] on: [by] added [added] to the group's keys, or, with [first], made the first keys for them, or, with
 * [left], started the keys again, leaving those out. Each a person's id (E2E-81, E2E-90).
 */
class KeyNote(val number: Long, val by: String, val added: List<String> = emptyList(), val first: Boolean = false,
    val left: List<String>? = null)

/** A key package this device published, with its private half. */
class HeldPackage(val published: ByteArray, val secret: ByteArray)

class MlsStep(val state: ByteArray, val commit: ByteArray, val welcome: ByteArray?)

/** [resync]: this device was in the keys already, and the commit takes its old place out. */
class MlsJoined(val state: ByteArray, val commit: ByteArray, val resync: Boolean = false)

/** A step, welcome or group the library does not take. Nothing of it is kept. */
class MlsRefused(cause: Throwable? = null) : Exception(cause)

/**
 * The MLS library (`android/mls/`) as a chat uses it, for this device. A group's state is bytes: every call takes what
 * was saved and gives new ones, so a step is kept only once the server has taken it. Refusals are [MlsRefused].
 */
interface ChatMls {
    val suite: Int
    /** A group of this device alone; [list]: a group's member list, or what a restarted chat's numbers carry on from. */
    fun create(chat: MlsChat, list: KeyList? = null): ByteArray
    fun join(chat: MlsChat, info: ByteArray, floor: Long, before: Held?): MlsJoined
    fun welcomed(chat: MlsChat, welcome: ByteArray, held: HeldPackage, floor: Long, before: Held?): ByteArray
    fun apply(state: ByteArray, chat: MlsChat, commit: ByteArray): MlsApplied
    /** [list]: a group's new member list; null keeps the one it has. */
    fun step(state: ByteArray, chat: MlsChat, remove: List<Long>, add: List<ByteArray>, list: KeyList? = null): MlsStep
    /** The saved group's member list; null for one that has none. */
    fun list(state: ByteArray): KeyList?
    /** The member list group information says it holds, before anything is joined. */
    fun infoList(chat: String, info: ByteArray): KeyList?
    fun active(state: ByteArray): Boolean
    fun keyNumber(state: ByteArray): Long
    fun contentKey(state: ByteArray): ByteArray
    fun groupInfo(state: ByteArray): ByteArray
    fun members(state: ByteArray): List<MlsMember>
    /** Whose a published package says it is; null when it cannot be added. */
    fun packageLeaf(published: ByteArray): Leaf?
}

/** What this device keeps of the chats' keys. Content keys are only ever added: earlier messages stay readable. */
interface ChatKeyStore {
    fun state(chat: String): ByteArray?
    fun saveState(chat: String, state: ByteArray)
    fun keep(chat: String, number: Long, key: ByteArray)
    fun pin(userId: String): Pin?
    fun savePin(userId: String, pin: Pin)
    /** Who the other one of a one-to-one chat was first seen to be. */
    fun peer(chat: String): String?
    fun savePeer(chat: String, userId: String)
}

/** This device: its ids, its signing key's public half and its account key's certificate. */
class OwnDevice(val userId: String, val deviceId: String, val publicKey: ByteArray, val certificate: ByteArray)

/**
 * [Ready]: messages may be sealed with `key` under `number`; `changed` names whose key changed, for a line in the chat.
 * [Blocked]: a changed key waits for approval. [Refused]: the server offered what a member's device does not accept.
 * [NoAnswer]: nothing was judged; try again. [Waiting]: a group this device may not come into yet. `list`: a group's member list.
 */
sealed interface Sync {
    class Ready(val number: Long, val key: ByteArray, val changed: List<String>, val list: KeyList? = null) : Sync
    class Blocked(val people: List<String>) : Sync
    data object Refused : Sync
    /** A group with no keys yet, asked about without making them (E2E-107): nothing is wrong there. */
    data object Unkeyed : Sync
    data object NoAnswer : Sync
    class Waiting(val why: Why) : Sync

    /** Its person is not listed with the key this device holds, or has as many devices in the keys as one person may (E2E-87). */
    enum class Why { UNLISTED, DEVICES }
}

/** Steps another device may win in a row before this one stops for now. */
private const val TRIES = 4

/** What this device goes by for a chat's people once it has met them as the server now describes them. */
internal class Met(val pins: Map<String, Pin>, val changed: List<String>, val blocked: List<String>)

/**
 * The other person of a one-to-one chat of [me]'s, or null when the server's list is not to be believed: it is exactly this person
 * and one other, the one first seen for this chat (E2E-70). Nobody else is added, pinned or handed keys.
 */
internal fun otherPerson(store: ChatKeyStore, chat: String, me: String, people: List<ChatPerson>): ChatPerson? {
    val other = people.singleOrNull { it.id != me }
    if (people.size != 2 || other == null) return null
    val first = store.peer(chat)
    if (first == null) store.savePeer(chat, other.id) else if (first != other.id) return null
    return other
}

/**
 * Brings this device up to a chat's newest keys (docs/encryption.md §4), a group's by `GroupSync.kt` and a one-to-one chat's here
 * (the web's `chat.ts`): apply the steps it has not seen, or add itself, or make the group; then take out any device nothing may
 * be sealed to and add those that are away. State is saved only after the server has taken a step, and one thread at a time works
 * on a chat. [old]: whether the newest step is too old to seal under (E2E-88). Blocks: never on the main thread.
 */
class ChatSync(private val server: KeyServer, private val store: ChatKeyStore, private val mls: ChatMls, private val self: OwnDevice,
    private val verify: Verify,
    /** A change to who a group's keys are for that this device made or checked. */
    private val note: (chat: String, KeyNote) -> Unit = { _, _ -> },
    private val old: (stepAt: Long?) -> Boolean = { false }) {

    private val locks = ConcurrentHashMap<String, Any>()

    private val groups = GroupSync(server, store, mls, self, verify, old, note)

    private val restarts = Restarts(server, store, mls, self, verify, note)

    /**
     * [packages]: this device's key packages, the published one first, then those it has since replaced. [group]: the chat is one;
     * [letIn]: those of its members that this person lets in (E2E-83). [make]: something is to be sealed, so a group without keys
     * gets its first ones; asking makes none (E2E-107).
     */
    fun sync(chat: String, packages: List<HeldPackage>, group: Boolean = false, letIn: List<String> = emptyList(),
        make: Boolean = false): Sync = locked(chat) {
        try {
            if (group) groups.run(chat, packages, letIn, make) else run(chat, packages)
        } catch (_: MlsRefused) {
            // A step or group that does not check out: nothing of it is kept, and nothing is sealed.
            Sync.Refused
        }
    }

    /** Whether a stuck group's keys may be started again from here (E2E-89). */
    fun restartable(chat: String): Again? = locked(chat) {
        try {
            restarts.restartable(chat)?.how
        } catch (_: MlsRefused) {
            null
        }
    }

    /** Starts a chat's keys again; whether it is stuck is the caller's to know. */
    fun restart(chat: String, group: Boolean) = locked(chat) {
        try {
            if (group) restarts.group(chat) else restarts.direct(chat)
        } catch (_: MlsRefused) {
            // Nothing of it is kept: the chat stays as it was.
        }
    }

    private fun <T> locked(chat: String, work: () -> T): T = synchronized(locks.getOrPut(chat) { Any() }, work)

    private fun run(chat: String, packages: List<HeldPackage>): Sync {
        val changed = mutableListOf<String>()
        /** The welcome already tried and not for any of the packages. */
        var notMine = 0L
        var attempt = 0
        while (attempt < TRIES) {
            attempt++
            var state = store.state(chat)
            /** The last state kept, by which keys offered in its place are judged. */
            var last = state
            val now = server.read(chat, state?.let(mls::keyNumber) ?: 0L) ?: return Sync.NoAnswer
            if (otherPerson(store, chat, self.userId, now.people) == null) return Sync.Refused
            val met = meet(store, self, now.people, chat, verify) ?: return Sync.Refused
            changed += met.changed
            if (met.blocked.isNotEmpty()) return Sync.Blocked(met.blocked)
            if (now.suite != null && now.suite != mls.suite) return Sync.Refused
            val facts = MlsChat(chat, now.people.mapNotNull { person ->
                met.pins[person.id]?.let { pin ->
                    MlsPerson(person.id, pin.key, pin.earlier + person.retiredKeys, person.devices.filter { it.live }.map { it.id })
                }
            })

            /** Whether this device is in the group: one kept from before its keys were replaced holds another device. */
            fun inside(group: ByteArray) = mls.active(group) && mls.members(group).any { it.leaf.deviceId == self.deviceId }


            // A step this device cannot take, or a new start of the keys: it comes in again (E2E-89).
            var lost = false
            if (state != null && mls.active(state)) {
                for (commit in now.steps) {
                    val next = commit?.let { taken(checkNotNull(state), facts, it)?.state }
                    if (next == null) {
                        lost = true
                        break
                    }
                    state = next
                    if (!mls.active(next)) break
                    keep(chat, mls, store, next)
                    last = next
                }
            }
            // Not in the group, taken out of it, or unable to follow it: add itself, or make it.
            if (lost || state == null || !inside(state)) {
                /** The number this device last held: nothing it joins may be from before it (E2E-102). */
                val reached = last?.let(mls::keyNumber) ?: 0L
                val held = last?.let { Held(mls.list(it), restartSince(now, reached)) }
                val offered = now.welcome
                if (offered != null && offered.number > notMine && packages.isNotEmpty()) {
                    val joined = fromWelcome(mls, facts, offered.welcome, packages, reached, held)
                    if (joined == null) {
                        notMine = offered.number
                    } else {
                        keep(chat, mls, store, joined)
                        attempt--
                    }
                    continue
                }
                val info = now.groupInfo
                val sent = if (info == null) {
                    publish(chat, mls.create(facts), null)
                } else {
                    val joined = mls.join(facts, info, reached, held)
                    if (mls.keyNumber(joined.state) <= reached) return Sync.Refused
                    publish(chat, joined.state, joined.commit)
                }
                if (sent == StepAnswer.FAILED) return Sync.NoAnswer
                continue
            }
            // Behind still: more steps than one answer holds. An answer that brings none is not believed.
            if (mls.keyNumber(state) < now.number) {
                if (now.steps.isEmpty()) return Sync.Refused
                attempt--
                continue
            }

            val inGroup = mls.members(state)
            val person = { id: String -> now.people.firstOrNull { it.id == id } }
            val gone = inGroup.filter { !current(it.leaf, person(it.leaf.userId), met.pins[it.leaf.userId], verify) }
            if (gone.any { it.leaf.deviceId == self.deviceId }) return Sync.Refused
            // Devices that are away are added by their key packages, so that they can read what is sealed from here on (E2E-50).
            val held = inGroup.map { it.leaf.deviceId }.toSet()
            val away = now.people.flatMap { p -> p.devices.filter { it.live && it.keyPackage != null && it.id !in held }.map { p to it } }
            if (gone.isNotEmpty() || away.isNotEmpty() || old(now.stepAt)) {
                val before = state
                val (next, added) = adding(addable(mls, away, met.pins, verify)) { add ->
                    mls.step(before, facts, gone.map { it.index }, add)
                }
                val unusable = away.map { it.second.id }.filter { it !in added }
                when (publish(chat, next.state, next.commit, next.welcome, added, unusable)) {
                    StepAnswer.TAKEN -> state = next.state
                    StepAnswer.LOST -> continue
                    StepAnswer.FAILED -> return Sync.NoAnswer
                }
            }
            return Sync.Ready(mls.keyNumber(state), mls.contentKey(state), changed.distinct())
        }
        return Sync.NoAnswer
    }

    /** The group the step leads to; null when this device cannot take it. */
    private fun taken(state: ByteArray, chat: MlsChat, commit: ByteArray): MlsApplied? = try {
        mls.apply(state, chat, commit)
    } catch (_: MlsRefused) {
        null
    }

    /** Sends this device's step; kept only once the server has taken it. */
    private fun publish(chat: String, next: ByteArray, commit: ByteArray?, welcome: ByteArray? = null, added: List<String> = emptyList(),
        unusable: List<String> = emptyList()): StepAnswer {
        val step = NewStep(mls.suite, commit, mls.groupInfo(next), mls.members(next).map { it.leaf.deviceId }, welcome,
            if (welcome == null) emptyList() else added, unusable)
        val sent = server.step(chat, mls.keyNumber(next), step)
        if (sent == StepAnswer.TAKEN) keep(chat, mls, store, next)
        return sent
    }
}

internal fun keep(chat: String, mls: ChatMls, store: ChatKeyStore, state: ByteArray) {
    store.keep(chat, mls.keyNumber(state), mls.contentKey(state))
    store.saveState(chat, state)
}

/**
 * Pins each account key, or takes note that it changed (E2E-45). Null: this person is offered a key this device does not hold.
 * [direct]: the one-to-one chat these are met in, which the others' pins remember (E2E-70); a group's leave that as it is.
 */
internal fun meet(store: ChatKeyStore, self: OwnDevice, people: List<ChatPerson>, direct: String?, verify: Verify): Met? {
    val pins = mutableMapOf<String, Pin>()
    val changed = mutableListOf<String>()
    val blocked = mutableListOf<String>()
    for (person in people) {
        var (pin, change) = look(store.pin(person.id), person.accountKey)
        // One's own key is not the server's to vouch for or a pin to approve: it is the one this device holds.
        if (change == Change.BLOCKED && person.id == self.userId) {
            val own = Leaf(self.userId, self.deviceId, self.publicKey, self.certificate)
            if (pin == null || !vouchedBy(own, listOfNotNull(person.accountKey), verify)) return null
            pin = approve(pin)
            change = Change.CHANGED
        }
        if (pin != null) {
            pins[person.id] = pin
            store.savePin(person.id, if (person.id == self.userId || direct == null) pin else pin.copy(chat = direct))
        }
        if (change == Change.BLOCKED) blocked += person.id else if (change == Change.CHANGED) changed += person.id
    }
    return Met(pins, changed, blocked)
}

/** The start again that came after the number this device held, with whose device made it; null: none did. */
internal fun restartSince(now: ServerChat, held: Long): Restart? {
    val at = now.restart?.takeIf { it.number > held } ?: return null
    return Restart(at.number, now.people.firstOrNull { p -> p.devices.any { it.id == at.device } }?.id)
}

/** The welcome joined with whichever package it is for; null when it is for none, or is an old one offered again. */
internal fun fromWelcome(mls: ChatMls, chat: MlsChat, welcome: ByteArray, packages: List<HeldPackage>, floor: Long,
    before: Held?): ByteArray? {
    for (held in packages) {
        try {
            val joined = mls.welcomed(chat, welcome, held, floor, before)
            return joined.takeIf { mls.keyNumber(it) > floor }
        } catch (_: MlsRefused) {
            // Not for this one.
        }
    }
    return null
}

/** Those away whose published package is theirs and may be sealed to: each device's id and package. */
internal fun addable(mls: ChatMls, away: List<Pair<ChatPerson, PublicDevice>>, pins: Map<String, Pin>,
    verify: Verify): List<Pair<String, ByteArray>> = away.mapNotNull { (person, device) ->
    val published = device.keyPackage ?: return@mapNotNull null
    val leaf = mls.packageLeaf(published) ?: return@mapNotNull null
    val theirs = leaf.userId == person.id && leaf.deviceId == device.id && current(leaf, person, pins[person.id], verify)
    if (theirs) device.id to published else null
}

/** A step adding these, without any the library refuses: one that is no good does not stop the message (E2E-71). */
internal fun adding(missing: List<Pair<String, ByteArray>>, step: (List<ByteArray>) -> MlsStep): Pair<MlsStep, List<String>> {
    val take = { add: List<Pair<String, ByteArray>> -> step(add.map { it.second }) }
    return try {
        take(missing) to missing.map { it.first }
    } catch (_: MlsRefused) {
        val good = missing.filter {
            try {
                // Only whether it is refused matters here; the step itself is made again below.
                take(listOf(it)).let { true }
            } catch (_: MlsRefused) {
                false
            }
        }
        take(good) to good.map { it.first }
    }
}
