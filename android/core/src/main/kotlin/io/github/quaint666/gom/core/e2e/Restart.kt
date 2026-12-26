package io.github.quaint666.gom.core.e2e

/**
 * Starting a chat's keys again when nothing can follow them (docs/encryption.md §4, E2E-89; the web's `restart.ts`): a new group
 * of this device alone, whose numbers carry on from the old one. The ordinary steps that follow add the others. [ChatSync] holds
 * the chat's lock, and nothing is kept unless the server takes the new start: another device's getting there first is as good.
 */

/** [LISTED]: as someone the list holds. [TRUSTING]: nobody it held is left, so the server's members are taken as they are. */
enum class Again { LISTED, TRUSTING }

internal class Restarts(private val server: KeyServer, private val store: ChatKeyStore, private val mls: ChatMls,
    private val self: OwnDevice, private val verify: Verify, private val note: (chat: String, KeyNote) -> Unit) {

    /** What a group's new start is made from. */
    class May(val how: Again, val now: ServerChat, val list: KeyList)

    /** Whether this device's person may start a group's keys again, with what is needed to; null: they may not. */
    fun restartable(chat: String): May? {
        val saved = store.state(chat)
        val held = saved?.let(mls::keyNumber) ?: 0L
        val now = server.read(chat, held) ?: return null
        if (now.number == 0L) return null
        val list = lastList(chat, saved, held, now) ?: return null
        val left = list.people.keys.any { id -> now.people.any { it.id == id } }
        if (left && self.userId !in list.people) return null
        return May(if (left) Again.LISTED else Again.TRUSTING, now, list)
    }

    /** The list this device goes by: the one it last held, else what the newest group information says, where that can be read. */
    private fun lastList(chat: String, saved: ByteArray?, held: Long, now: ServerChat): KeyList? = try {
        if (saved != null && held >= now.from - 1) mls.list(saved) else now.groupInfo?.let { mls.infoList(chat, it) }
    } catch (_: MlsRefused) {
        null
    }

    fun group(chat: String) {
        val may = restartable(chat) ?: return
        val met = meet(store, self, may.now.people, null, verify) ?: return
        if (met.blocked.isNotEmpty()) return
        val number = may.now.number + 1
        val people = may.now.people.mapNotNull { person ->
            val was = may.list.people[person.id]
            if (may.how == Again.LISTED && was == null) return@mapNotNull null
            person.id to ListEntry(met.pins[person.id]?.key ?: was?.key, if (may.how == Again.LISTED) checkNotNull(was).first else number)
        }.toMap()
        // A key the list held for someone the server now gives none for is still one the library may take.
        val facts = MlsChat(chat, may.now.people.map { person ->
            val pin = met.pins[person.id]
            MlsPerson(person.id, pin?.key.orEmpty(), pin?.earlier.orEmpty() + person.retiredKeys +
                listOfNotNull(pin?.key, may.list.people[person.id]?.key), person.devices.filter { it.live }.map { it.id }, pin?.waiting)
        }, group = true)
        val next = mls.create(facts, KeyList(may.now.number, people))
        if (!send(chat, number, next, people.keys.toList())) return
        val left = may.list.people.keys.filter { id -> id !in people && may.now.people.any { it.id == id } }
        note(chat, KeyNote(number, self.userId, left = left))
    }

    /** A one-to-one chat's, which either of its two may send. */
    fun direct(chat: String) {
        val saved = store.state(chat)
        val now = server.read(chat, saved?.let(mls::keyNumber) ?: 0L) ?: return
        if (now.number == 0L || otherPerson(store, chat, self.userId, now.people) == null) return
        val met = meet(store, self, now.people, chat, verify) ?: return
        if (met.blocked.isNotEmpty()) return
        val facts = MlsChat(chat, now.people.mapNotNull { person ->
            met.pins[person.id]?.let { pin ->
                MlsPerson(person.id, pin.key, pin.earlier + person.retiredKeys, person.devices.filter { it.live }.map { it.id })
            }
        })
        send(chat, now.number + 1, mls.create(facts, KeyList(now.number, emptyMap())), null)
    }

    private fun send(chat: String, number: Long, next: ByteArray, people: List<String>?): Boolean {
        val step = NewStep(mls.suite, null, mls.groupInfo(next), mls.members(next).map { it.leaf.deviceId }, people = people,
            restart = true)
        if (server.step(chat, number, step) != StepAnswer.TAKEN) return false
        keep(chat, mls, store, next)
        return true
    }
}
