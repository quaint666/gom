package io.github.quaint666.gom.core.e2e

/** The most devices one step adds. */
private const val MAX_ADDS = 25
/** Steps another device may win in a row before this one stops for now. */
private const val TRIES = 4

/**
 * Brings this device up to a group's newest keys (docs/encryption.md §4; the web's `group.ts`), with what a group adds to a
 * one-to-one chat: its signed member list, who is waiting to be listed and which devices should be in it. The library checks every
 * change against the list. The first keys of a group are not made here: whoever makes them must be shown who they are for
 * (E2E-81), which this app does not do yet. [ChatSync] holds the chat's lock.
 */
internal class GroupSync(private val server: KeyServer, private val store: ChatKeyStore, private val mls: ChatMls,
    private val self: OwnDevice, private val verify: Verify, private val old: (stepAt: Long?) -> Boolean) {

    fun run(chat: String, packages: List<HeldPackage>, letIn: List<String>): Sync {
        val changed = mutableListOf<String>()
        val own = Leaf(self.userId, self.deviceId, self.publicKey, self.certificate)
        var notMine = 0L
        var attempt = 0
        while (attempt < TRIES) {
            attempt++
            val saved = store.state(chat)
            /** The number this device last held: nothing it joins may be from before it (E2E-102). */
            val floor = saved?.let(mls::keyNumber) ?: 0L
            var last = saved
            val now = server.read(chat, floor) ?: return Sync.NoAnswer
            val met = meet(store, self, now.people, null, verify) ?: return Sync.Refused
            changed += met.changed
            val member = { id: String -> now.people.firstOrNull { it.id == id } }
            val facts = MlsChat(chat, now.people.map { person ->
                val pin = met.pins[person.id]
                // One who has set none up yet is a member all the same, under no key.
                MlsPerson(person.id, pin?.key.orEmpty(), pin?.earlier.orEmpty() + person.retiredKeys,
                    person.devices.filter { it.live }.map { it.id }, pin?.waiting)
            }, group = true)
            if (now.suite != null && now.suite != mls.suite) return Sync.Refused

            // Left and came in again: what it held is of no use to follow, only to know how far it had got.
            var state = saved?.takeIf { floor >= now.from - 1 }
            // A step this device cannot take, or a new start of the keys: it comes in again (E2E-89).
            var lost = false
            if (state != null && mls.active(state)) {
                for (commit in now.steps) {
                    val next = commit?.let { taken(checkNotNull(state), facts, it) }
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

            if (lost || state == null || !mls.active(state)) {
                val reached = last?.let(mls::keyNumber) ?: 0L
                // What was held before this person left is nothing to compare with.
                val before = last?.takeIf { floor >= now.from - 1 }?.let { Held(mls.list(it), restartSince(now, reached)) }
                val offered = now.welcome
                if (offered != null && offered.number > notMine && packages.isNotEmpty()) {
                    val joined = fromWelcome(mls, facts, offered.welcome, packages, reached, before)
                    if (joined == null) {
                        notMine = offered.number
                    } else {
                        keep(chat, mls, store, joined)
                        attempt--
                    }
                    continue
                }
                // Joining is a step of this device's own, and nothing is sealed to a key that waits.
                if (met.blocked.isNotEmpty()) return Sync.Blocked(met.blocked)
                val info = now.groupInfo ?: return Sync.Refused
                val list = mls.infoList(chat, info) ?: return Sync.Refused
                // A device whose person is not listed with the key it holds sends no step (E2E-84).
                val mine = list.people[self.userId]?.key
                if (mine == null || !vouchedBy(own, listOf(mine), verify)) return Sync.Waiting(Sync.Why.UNLISTED)
                if (member(self.userId)?.devices?.firstOrNull { it.id == self.deviceId }?.wanted == false) {
                    return Sync.Waiting(Sync.Why.DEVICES)
                }
                val joined = mls.join(facts, info, reached, before)
                if (mls.keyNumber(joined.state) <= reached) return Sync.Refused
                // To the server, a device already in the keys steps as a member, who lists nobody that has gone.
                val people = list.people.keys.filter { !joined.resync || member(it) != null }
                if (publish(chat, joined.state, joined.commit, people) == StepAnswer.FAILED) return Sync.NoAnswer
                continue
            }
            // Behind still (more steps than one answer holds); with none that moved it on, the server is not to be followed.
            if (mls.keyNumber(state) < now.number) {
                if (mls.keyNumber(state) == floor) return Sync.Refused
                attempt--
                continue
            }
            if (met.blocked.isNotEmpty()) return Sync.Blocked(met.blocked)

            val list = mls.list(state) ?: return Sync.Refused
            // Who has gone is taken off (E2E-85); a member's key is written as pinned here (E2E-82).
            val entries = list.people.filterKeys { member(it) != null }
                .mapValues { (id, entry) -> entry.copy(key = met.pins[id]?.key ?: entry.key) }.toMutableMap()
            // Who a member lets in is listed from the number this step will make (E2E-83).
            for (id in letIn) {
                if (member(id) != null && id !in entries) entries[id] = ListEntry(met.pins[id]?.key, mls.keyNumber(state) + 1)
            }
            val wanted = KeyList(list.base, entries)
            val inGroup = mls.members(state)
            val (unsafe, safe) = inGroup.partition {
                it.leaf.userId !in entries || !current(it.leaf, member(it.leaf.userId), met.pins[it.leaf.userId], verify)
            }
            if (unsafe.any { it.leaf.deviceId == self.deviceId }) return Sync.Refused
            // Unused or past the limit: taken out by the next step, which they are no reason to make (E2E-87).
            val unused = safe.filter { held ->
                held.leaf.deviceId != self.deviceId &&
                    member(held.leaf.userId)?.devices?.firstOrNull { it.id == held.leaf.deviceId }?.wanted == false
            }
            val there = inGroup.map { it.leaf.deviceId }.toSet()
            val away = now.people.filter { it.id in entries }.flatMap { person ->
                person.devices.filter { it.wanted && it.live && it.keyPackage != null && it.id !in there }.map { person to it }
            }
            val missing = addable(mls, away, met.pins, verify)
            val rewrite = wanted != list
            if (now.stale || unsafe.isNotEmpty() || rewrite || missing.isNotEmpty() || old(now.stepAt)) {
                val from = state
                val batch = missing.take(MAX_ADDS)
                val (next, added) = adding(batch) { add ->
                    mls.step(from, facts, (unsafe + unused).map { it.index }, add, wanted.takeIf { rewrite })
                }
                // Packages that are not their device's, or that the library refused: the server drops them.
                val unusable = away.map { it.second.id }.filter { id ->
                    missing.none { it.first == id } || (batch.any { it.first == id } && id !in added)
                }
                when (publish(chat, next.state, next.commit, entries.keys.toList(), next.welcome, added, unusable)) {
                    StepAnswer.TAKEN -> state = next.state
                    StepAnswer.LOST -> continue
                    StepAnswer.FAILED -> return Sync.NoAnswer
                }
                // The rest go in the next step, which is not a try lost.
                if (missing.size > batch.size && added.isNotEmpty()) {
                    attempt--
                    continue
                }
            }
            return Sync.Ready(mls.keyNumber(state), mls.contentKey(state), changed.distinct(), mls.list(state))
        }
        return Sync.NoAnswer
    }

    /** The group the step leads to; null when this device cannot take it. */
    private fun taken(state: ByteArray, chat: MlsChat, commit: ByteArray): ByteArray? = try {
        mls.apply(state, chat, commit)
    } catch (_: MlsRefused) {
        null
    }

    /** Sends this device's step; kept only once the server has taken it. */
    private fun publish(chat: String, next: ByteArray, commit: ByteArray, people: List<String>, welcome: ByteArray? = null,
        added: List<String> = emptyList(), unusable: List<String> = emptyList()): StepAnswer {
        val devices = mls.members(next).filter { it.leaf.userId in people }.map { it.leaf.deviceId }
        val step = NewStep(mls.suite, commit, mls.groupInfo(next), devices, welcome, if (welcome == null) emptyList() else added,
            unusable, people)
        val sent = server.step(chat, mls.keyNumber(next), step)
        if (sent == StepAnswer.TAKEN) keep(chat, mls, store, next)
        return sent
    }
}
