package io.github.quaint666.gom.core.e2e

import java.util.concurrent.ConcurrentHashMap

/** A person as the MLS library's own checks judge their devices: the pinned key, the ones before it, and the devices still live. */
class MlsPerson(val userId: String, val accountKey: String, val earlierKeys: List<String>, val liveDevices: List<String>)

class MlsChat(val id: String, val people: List<MlsPerson>)

class MlsMember(val index: Long, val leaf: Leaf)

/** A key package this device published, with its private half. */
class HeldPackage(val published: ByteArray, val secret: ByteArray)

class MlsStep(val state: ByteArray, val commit: ByteArray, val welcome: ByteArray?)

class MlsJoined(val state: ByteArray, val commit: ByteArray)

/** A step, welcome or group the library does not take. Nothing of it is kept. */
class MlsRefused(cause: Throwable? = null) : Exception(cause)

/**
 * The MLS library (`android/mls/`) as a one-to-one chat uses it, for this device. A group's state is bytes: every call takes what
 * was saved and gives new ones, so a step is kept only once the server has taken it. Refusals are [MlsRefused].
 */
interface ChatMls {
    val suite: Int
    fun create(chat: MlsChat): ByteArray
    fun join(chat: MlsChat, info: ByteArray, floor: Long): MlsJoined
    fun welcomed(chat: MlsChat, welcome: ByteArray, held: HeldPackage, floor: Long): ByteArray
    fun apply(state: ByteArray, chat: MlsChat, commit: ByteArray): ByteArray
    fun step(state: ByteArray, chat: MlsChat, remove: List<Long>, add: List<ByteArray>): MlsStep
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
 * [NoAnswer]: nothing was judged; try again.
 */
sealed interface Sync {
    class Ready(val number: Long, val key: ByteArray, val changed: List<String>) : Sync
    class Blocked(val people: List<String>) : Sync
    data object Refused : Sync
    data object NoAnswer : Sync
}

/** Steps another device may win in a row before this one stops for now. */
private const val TRIES = 4

private class Met(val pins: Map<String, Pin>, val changed: List<String>, val blocked: List<String>)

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
 * Brings this device up to a one-to-one chat's newest keys (docs/encryption.md §4; the web's `chat.ts`): apply the steps it has
 * not seen, or add itself, or make the group; then take out any device nothing may be sealed to and add those that are away. State
 * is saved only after the server has taken a step, and one thread at a time works on a chat. [old]: whether the newest step is
 * too old to seal under (E2E-88). Blocks: never on the main thread.
 */
class ChatSync(private val server: KeyServer, private val store: ChatKeyStore, private val mls: ChatMls, private val self: OwnDevice,
    private val verify: Verify, private val old: (stepAt: Long?) -> Boolean = { false }) {

    private val locks = ConcurrentHashMap<String, Any>()

    /** [packages]: this device's key packages, the published one first, then those it has since replaced. */
    fun sync(chat: String, packages: List<HeldPackage>): Sync = synchronized(locks.getOrPut(chat) { Any() }) {
        try {
            run(chat, packages)
        } catch (_: MlsRefused) {
            // A step or group that does not check out: nothing of it is kept, and nothing is sealed.
            Sync.Refused
        }
    }

    private fun run(chat: String, packages: List<HeldPackage>): Sync {
        val changed = mutableListOf<String>()
        /** The welcome already tried and not for any of the packages. */
        var notMine = 0L
        var attempt = 0
        while (attempt < TRIES) {
            attempt++
            var state = store.state(chat)
            /** The number this device last held: nothing it joins may be from before it (E2E-102). */
            val floor = state?.let(mls::keyNumber) ?: 0L
            val now = server.read(chat, floor) ?: return Sync.NoAnswer
            if (otherPerson(store, chat, self.userId, now.people) == null) return Sync.Refused
            val met = meet(chat, now.people) ?: return Sync.Refused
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

            if (state != null && mls.active(state)) {
                for (commit in now.steps) {
                    val next = mls.apply(checkNotNull(state), facts, commit)
                    state = next
                    if (!mls.active(next)) break
                    keep(chat, next)
                }
            }
            // Not in the group, or taken out of it: add itself, or make it.
            if (state == null || !inside(state)) {
                val offered = now.welcome
                if (offered != null && offered.number > notMine && packages.isNotEmpty()) {
                    val joined = fromWelcome(facts, offered.welcome, packages, floor)
                    if (joined == null) {
                        notMine = offered.number
                    } else {
                        keep(chat, joined)
                        attempt--
                    }
                    continue
                }
                val info = now.groupInfo
                val sent = if (info == null) {
                    publish(chat, mls.create(facts), null)
                } else {
                    val joined = mls.join(facts, info, floor)
                    if (mls.keyNumber(joined.state) <= floor) return Sync.Refused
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
                val (next, added) = adding(addable(away, met.pins)) { add -> mls.step(before, facts, gone.map { it.index }, add) }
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

    /** Pins each account key, or takes note that it changed (E2E-45). Null: this person is offered a key this device does not hold. */
    private fun meet(chat: String, people: List<ChatPerson>): Met? {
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
                store.savePin(person.id, if (person.id == self.userId) pin else pin.copy(chat = chat))
            }
            if (change == Change.BLOCKED) blocked += person.id else if (change == Change.CHANGED) changed += person.id
        }
        return Met(pins, changed, blocked)
    }

    /** The welcome joined with whichever package it is for; null when it is for none, or is an old one offered again. */
    private fun fromWelcome(chat: MlsChat, welcome: ByteArray, packages: List<HeldPackage>, floor: Long): ByteArray? {
        for (held in packages) {
            try {
                val joined = mls.welcomed(chat, welcome, held, floor)
                return joined.takeIf { mls.keyNumber(it) > floor }
            } catch (_: MlsRefused) {
                // Not for this one.
            }
        }
        return null
    }

    /** Those away whose published package is theirs and may be sealed to: each device's id and package. */
    private fun addable(away: List<Pair<ChatPerson, PublicDevice>>, pins: Map<String, Pin>): List<Pair<String, ByteArray>> =
        away.mapNotNull { (person, device) ->
            val published = device.keyPackage ?: return@mapNotNull null
            val leaf = mls.packageLeaf(published) ?: return@mapNotNull null
            val theirs = leaf.userId == person.id && leaf.deviceId == device.id && current(leaf, person, pins[person.id], verify)
            if (theirs) device.id to published else null
        }

    /** A step adding these, without any the library refuses: one that is no good does not stop the message (E2E-71). */
    private fun adding(missing: List<Pair<String, ByteArray>>, step: (List<ByteArray>) -> MlsStep): Pair<MlsStep, List<String>> {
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

    /** Sends this device's step; kept only once the server has taken it. */
    private fun publish(chat: String, next: ByteArray, commit: ByteArray?, welcome: ByteArray? = null, added: List<String> = emptyList(),
        unusable: List<String> = emptyList()): StepAnswer {
        val step = NewStep(mls.suite, commit, mls.groupInfo(next), mls.members(next).map { it.leaf.deviceId }, welcome,
            if (welcome == null) emptyList() else added, unusable)
        val sent = server.step(chat, mls.keyNumber(next), step)
        if (sent == StepAnswer.TAKEN) keep(chat, next)
        return sent
    }

    private fun keep(chat: String, state: ByteArray) {
        store.keep(chat, mls.keyNumber(state), mls.contentKey(state))
        store.saveState(chat, state)
    }
}
