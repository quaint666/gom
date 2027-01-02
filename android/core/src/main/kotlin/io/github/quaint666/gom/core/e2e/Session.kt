package io.github.quaint666.gom.core.e2e

import io.github.quaint666.gom.core.Answer
import java.util.concurrent.ConcurrentHashMap
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

private const val DAY = 24L * 60 * 60 * 1000
/** A key number no chat has reached: asking for the steps after it brings the people and none. */
private const val NO_STEPS = Int.MAX_VALUE.toLong()
/** The most keys one request hands over, as the server takes them. */
private const val AT_ONCE = 100

/** What is shown of the other person's key; [waiting]: a verified person's changed key, not yet approved (E2E-59). */
data class Safety(val number: String?, val verified: Boolean, val waiting: String?)

/** The keys made for chats of groups this device has seen, by name, so that they can be deleted once it is out of one. */
private const val GROUPS = "groups"

/** Where this device stands with a group's keys. [STUCK]: what the server offers is not taken. */
enum class Standing { READY, UNLISTED, DEVICES, BLOCKED, STUCK }

/** [waiting]: members the keys do not list, who wait to be let in (E2E-83); [blocked]: whose changed key waits for approval. */
data class GroupKeys(val standing: Standing, val waiting: List<String> = emptyList(), val blocked: List<String> = emptyList(),
    /** The keys can be started again from here (E2E-89). */
    val again: Again? = null)

/**
 * Whose key changed (E2E-45), and who was handed earlier keys (E2E-11), since this was last asked. [stuck]: a one-to-one chat
 * whose keys this device cannot follow (E2E-89).
 */
data class ChatNews(val changed: List<String>, val given: List<String>, val stuck: Boolean = false)

/** What this device sends for a message: what is sealed, or why nothing may be (a code, as the server's). */
sealed interface Sealing {
    class Done(val keyNumber: Long, val ciphertext: String, val signature: String) : Sealing
    class Refused(val code: String) : Sealing
}

/** A revision lower than one seen is an old edit offered again (E2E-41); a sticker is never edited, nor edited into. */
internal fun current(keys: PhoneKeys, chat: String, sender: String, clientId: String, content: Content, revision: Int): Boolean {
    val seen = keys.note("rev:$chat:$sender:$clientId")?.split(' ')
    val newest = seen?.first()?.toIntOrNull() ?: 0
    return revision >= newest && !(revision > 0 && (content is Content.Sticker || seen?.contains("s") == true))
}

private data class Said(val chat: String, val sender: String, val clientId: String, val sealed: Envelope64)

/**
 * One device's encrypted chats, one-to-one and groups (the web's `session.ts`, `handing.ts`, `former.ts` and `pins.ts`): seal a
 * message under the newest keys, open one with whatever key it needs (kept here, in the person's backup, handed over, or by
 * catching up), and keep the backup and the pins up to date. Blocks: never on the main thread. Never log what passes through here.
 */
internal class Session(val identity: Identity, private val keys: PhoneKeys,
    private val send: (method: String, path: String, json: String?) -> Answer, private val crypto: E2eCrypto,
    private val refreshDays: () -> Long?, private val now: () -> Long,
    /** A thread has no keys of its own: they are its group's (THR-15). What is signed names the thread. */
    private val home: (String) -> String = { it }) {

    private val userId = identity.userId
    private val accountKey = base64(crypto.publicKey(identity.accountSecret))
    private val deviceKeys = DeviceKeys(keys, crypto, send, now)
    /** Each chat's people as last read, to check a message's sender against. A one-to-one chat's only as it can be (E2E-70). */
    private val people = ConcurrentHashMap<String, List<ChatPerson>>()
    /** Each pin as the server last had it, as far as this device knows. */
    private val there = ConcurrentHashMap<String, String>()
    private var followed = false
    /** Those who have left each group, for checking what they said there and nothing else (E2E-36). */
    private val former = ConcurrentHashMap<String, List<ChatPerson>>()
    private val changed = ConcurrentHashMap<String, Set<String>>()
    private val given = ConcurrentHashMap<String, Set<String>>()
    private val stuck: MutableSet<String> = ConcurrentHashMap.newKeySet()
    private val lines = LineStore(keys)
    private val mls = crypto.mls(identity)
    /** Opened words, in memory only (MSG-66). */
    private val opened = ConcurrentHashMap<Said, Opened>()
    /** What was looked for to open a message and not found, so that the next message needing it does not ask again (E2E-119). */
    private val missing: MutableSet<String> = ConcurrentHashMap.newKeySet()
    /** The newest revision of each message looked at since the app started. */
    private val revisions = ConcurrentHashMap<Triple<String, String, String>, Int>()

    private val store = object : ChatKeyStore {
        override fun state(chat: String) = keys.state(chat)
        override fun saveState(chat: String, state: ByteArray) = keys.saveState(chat, state)

        override fun keep(chat: String, number: Long, key: ByteArray) {
            keys.keep(chat, number, key)
            backUp(chat, number)
        }

        override fun pin(userId: String): Pin? {
            follow(again = false)
            return keys.pin(userId)
        }

        override fun savePin(userId: String, pin: Pin) {
            keys.savePin(userId, pin)
            sendPin(userId, pin)
        }

        override fun peer(chat: String): String? {
            follow(again = false)
            return keys.peer(chat)
        }

        override fun savePeer(chat: String, userId: String) = keys.savePeer(chat, userId)
    }

    private val http = HttpKeyServer(send)

    private val server = object : KeyServer {
        override fun read(chat: String, after: Long): ServerChat? = http.read(chat, after)?.also {
            if (!isGroup(chat) && otherPerson(store, chat, userId, it.people) == null) people.remove(chat) else people[chat] = it.people
        }

        override fun step(chat: String, number: Long, step: NewStep) = http.step(chat, number, step)
    }

    private val chatSync = ChatSync(server, store, mls,
        OwnDevice(userId, identity.deviceId, identity.devicePublic, identity.certificate), crypto.verify, ::noted) { at ->
        val days = refreshDays()
        at != null && days != null && now() - at > days * DAY
    }

    /** Publishes the account's encryption key, so that others can hand this person earlier keys, and the key package. */
    fun publish() {
        val public = base64(crypto.hpke.publicKey(encryptionSeed(identity.accountSecret)))
        val certificate = crypto.sign(identity.accountSecret)(encryptionKeyClaim(userId, public))
        val body = JSONObject().put("accountKey", accountKey).put("publicKey", public).put("certificate", base64(certificate))
        // Not taken: the next start publishes both again.
        if (send("PUT", "/api/keys/encryption", body.toString()).ok) packages()
    }

    @Synchronized
    private fun packages() = deviceKeys.publishPackage(identity).held

    fun isGroup(chat: String) = keys.note(GROUPS)?.split(' ')?.contains(chat) == true

    private fun groups() = keys.note(GROUPS)?.split(' ')?.filter { it.isNotEmpty() }.orEmpty()

    /** [chat] is a group: remembered, as its messages are opened where only its id is known. */
    @Synchronized
    fun group(chat: String) {
        if (!isGroup(chat)) keys.saveNote(GROUPS, (groups() + chat).joinToString(" "))
    }

    /**
     * Catches this device up with a chat, then hands the others the keys they lack (E2E-56). [letIn]: a group's members to list as
     * well (E2E-83). [make]: something is to be sealed (E2E-107).
     */
    fun sync(chat: String, letIn: List<String> = emptyList(), make: Boolean = false): Sync {
        val result = chatSync.sync(chat, packages(), isGroup(chat), letIn, make)
        if (!isGroup(chat)) {
            if (result == Sync.Refused) stuck.add(chat) else if (result is Sync.Ready) stuck.remove(chat)
        }
        if (result is Sync.Ready) {
            val news = result.changed.filter { it != userId }
            if (news.isNotEmpty()) {
                changed.merge(chat, news.toSet()) { a, b -> a + b }
                if (isGroup(chat)) {
                    val name = names(chat)
                    news.forEach { lines.add(chat, KeyLine(result.number, LineKind.CHANGED, names = listOf(name(it)))) }
                }
            }
            // Keys the backup did not take when they were made.
            for (number in 1..result.number) backUp(chat, number)
            give(chat, result.number, result.list)
        }
        return result
    }

    /** A group's keys as its screen shows them, after catching up; null when there is no answer to judge by. */
    fun standing(chat: String, letIn: List<String> = emptyList()): GroupKeys? = when (val result = sync(chat, letIn)) {
        is Sync.Ready -> GroupKeys(Standing.READY,
            waiting = people[chat].orEmpty().map { it.id }.filter { it != userId && result.list?.people?.containsKey(it) != true })
        // One who only waits is offered a new start where nobody listed is left to let them in.
        is Sync.Waiting -> if (result.why == Sync.Why.DEVICES) GroupKeys(Standing.DEVICES)
            else GroupKeys(Standing.UNLISTED, again = chatSync.restartable(chat)?.takeIf { it == Again.TRUSTING })
        is Sync.Blocked -> GroupKeys(Standing.BLOCKED, blocked = result.people)
        // The first thing sent makes them, so the message field stays open.
        Sync.Unkeyed -> GroupKeys(Standing.READY)
        Sync.Refused -> GroupKeys(Standing.STUCK, again = chatSync.restartable(chat))
        Sync.NoAnswer -> null
    }

    /** Starts a stuck chat's keys again (E2E-89). One that is stuck no longer, or may not be from here, is left alone. */
    fun restart(chat: String) {
        val before = sync(chat)
        val may = if (!isGroup(chat)) before == Sync.Refused else when (before) {
            Sync.Refused -> true
            is Sync.Waiting -> before.why == Sync.Why.UNLISTED && chatSync.restartable(chat) == Again.TRUSTING
            else -> false
        }
        if (!may) return
        chatSync.restart(chat, isGroup(chat))
        sync(chat)
    }

    /** The members' names as the server has them now; "" for one it does not name, or with no answer. */
    private fun names(chat: String): (String) -> String {
        val answer = send("GET", "/api/conversations/${safe(chat)}/members", null)
        val all = try {
            if (answer.ok) JSONArray(answer.body) else JSONArray()
        } catch (_: JSONException) {
            JSONArray()
        }
        val named = (0 until all.length()).mapNotNull(all::optJSONObject).associate { it.optString("id") to it.optString("displayName") }
        return { named[it].orEmpty() }
    }

    /** A change to who a group's keys are for, kept as its thread's lines, by name (E2E-90). */
    private fun noted(chat: String, note: KeyNote) {
        val name = names(chat)
        val left = note.left
        when {
            left != null -> {
                lines.add(chat, KeyLine(note.number, LineKind.RESTARTED, name(note.by)))
                if (left.isNotEmpty()) lines.add(chat, KeyLine(note.number, LineKind.LEFT_OUT, names = left.map(name)))
            }
            note.first -> lines.add(chat, KeyLine(note.number, LineKind.MADE_FOR, names = note.added.map(name)))
            else -> lines.add(chat, KeyLine(note.number, LineKind.ADDED, name(note.by), note.added.map(name)))
        }
    }

    fun lines(chat: String) = lines.read(chat)

    /** Whom a group's keys are for, beside this person, as last held here, each with what is pinned of them (E2E-105). */
    fun members(chat: String): List<Pair<String, Safety>> {
        val state = keys.state(chat) ?: return emptyList()
        return mls.list(state)?.people?.keys.orEmpty().filter { it != userId }.map { it to about(it) }
    }

    /** The people the server has in a group that has keys; null for one without any, or with no answer. */
    private fun keyed(chat: String): List<String>? = server.read(chat, NO_STEPS)?.takeIf { it.number > 0 }?.people?.map { it.id }

    /** A member's own act of adding or approving someone lists them at once; a step that fails leaves them waiting (E2E-83). */
    fun <T> adding(chat: String, act: () -> T): T {
        val before = if (isGroup(chat)) keyed(chat) else null
        val done = act()
        if (before != null) {
            val fresh = keyed(chat).orEmpty().filter { it !in before }
            if (fresh.isNotEmpty()) sync(chat, fresh)
        }
        return done
    }

    /** The keys of a group missing from the conversation list are deleted once the server says it is not ours (E2E-106). */
    @Synchronized
    fun left(present: Set<String>) {
        for (chat in groups().filter { it !in present }) {
            if (send("GET", "/api/keys/chats/${safe(chat)}?after=$NO_STEPS", null).status != 404) continue
            keys.forget(chat)
            people.remove(chat)
            former.remove(chat)
            opened.keys.removeAll { it.chat == chat }
            keys.saveNote(GROUPS, (groups() - chat).joinToString(" "))
        }
    }

    fun news(chat: String) =
        ChatNews(changed.remove(chat).orEmpty().toList(), given.remove(chat).orEmpty().toList(), chat in stuck)

    /** The newest keys, after catching up; else why nothing may be sealed. */
    private fun newest(chat: String, make: Boolean = false, sealWith: (Sync.Ready) -> Sealing): Sealing =
        when (val result = sync(home(chat), make = make)) {
        is Sync.Ready -> sealWith(result)
        Sync.NoAnswer -> Sealing.Refused("network")
        is Sync.Blocked, is Sync.Waiting, Sync.Refused, Sync.Unkeyed -> Sealing.Refused("chat_blocked")
    }

    /** Whether something can be sealed for [chat] now: what is [Sealing.Done] carries nothing. */
    fun ready(chat: String): Sealing = newest(chat, make = true) { Sealing.Done(it.number, "", "") }

    /** [files] are sealed into the message's box; [revision] is how many times its words have been changed (E2E-41). */
    fun seal(chat: String, clientId: String, content: Content, replyTo: String?, files: List<FileRef> = emptyList(),
        revision: Int = 0): Sealing = newest(chat, make = true) { ready ->
        val header = Header(chat, userId, clientId, replyTo.orEmpty(), ready.number, revision)
        val said = if (files.isEmpty() || content !is Content.Words) content
            else content.copy(box = sealFiles(ready.key, header, files))
        val sealed = sealMessage(ready.key, header, said, crypto.sign(identity.deviceSecret))
        val ciphertext = base64(sealed.ciphertext)
        val signature = base64(sealed.signature)
        // Known already, so that the sent message is shown at once.
        opened[Said(chat, userId, clientId, Envelope64(ready.number, identity.deviceId, ciphertext, signature, replyTo, revision))] =
            Opened(said, false, files.ifEmpty { null })
        Sealing.Done(ready.number, ciphertext, signature)
    }

    /** This person's reaction to a message, under the newest keys (E2E-78); [Sealing.Done.ciphertext] is the sealed emoji. */
    fun sealReaction(chat: String, messageId: String, emoji: String): Sealing = newest(chat, make = true) { ready ->
        val sealed = sealReaction(ready.key, ReactionHeader(chat, messageId, userId, ready.number), emoji,
            crypto.sign(identity.deviceSecret))
        Sealing.Done(ready.number, base64(sealed.sealed), base64(sealed.signature))
    }

    /** Null when it cannot be opened, is not what [reactor]'s device signed, or is none of [allowed]. */
    fun openReaction(chat: String, messageId: String, reactor: String, keyNumber: Long, device: String, sealed: String,
        signature: String, allowed: List<String>): String? {
        val signer = deviceKey(home(chat), reactor, device) ?: return null
        val reaction = SealedReaction(unbase64(sealed) ?: return null, unbase64(signature) ?: return null)
        val header = ReactionHeader(chat, messageId, reactor, keyNumber)
        val open = { key: ByteArray -> openReaction(key, header, reaction, signer.key, crypto.verify, allowed) }
        val key = contentKey(home(chat), keyNumber) { open(it) != null } ?: return null
        return open(key)
    }

    /** What is already known of a message, with no request and no disk: null when it has to be opened. */
    fun peek(chat: String, sender: String, clientId: String, sealed: Envelope64): Opened? =
        opened[Said(chat, sender, clientId, sealed)]?.takeIf { sealed.revision >= (revisions[Triple(chat, sender, clientId)] ?: 0) }

    /** Null when it cannot be opened: no key for it here, or it is not what its sender signed. */
    fun open(chat: String, sender: String, clientId: String, sealed: Envelope64): Opened? {
        val said = Said(chat, sender, clientId, sealed)
        val result = opened[said] ?: decrypt(said) ?: return null
        if (!current(keys, chat, sender, clientId, result.content, sealed.revision)) return null
        see(chat, sender, clientId, result.content, sealed.revision)
        revisions.merge(Triple(chat, sender, clientId), sealed.revision) { a, b -> maxOf(a, b) }
        opened[said] = result
        return result
    }

    private fun decrypt(said: Said): Opened? {
        val (chat, sender, clientId, sealed) = said
        val signer = deviceKey(home(chat), sender, sealed.device) ?: return null
        val open = { key: ByteArray -> openSealed(key, signer, chat, sender, clientId, sealed, crypto.verify) }
        val key = contentKey(home(chat), sealed.keyNumber) { open(it) != null } ?: return null
        return open(key)
    }

    /** Only what a later one is judged by is written down: an edit, and that it is a sticker. */
    private fun see(chat: String, sender: String, clientId: String, content: Content, revision: Int) {
        val name = "rev:$chat:$sender:$clientId"
        val seen = keys.note(name)
        val sticker = content is Content.Sticker
        if (revision > (seen?.substringBefore(' ')?.toIntOrNull() ?: 0) || (sticker && seen == null)) {
            keys.saveNote(name, if (sticker) "$revision s" else "$revision")
        }
    }

    /**
     * The sending device's key, as [signerOf] judges it, once the person has been read and met. [left]: a person who has left a
     * group is looked for too, to check what they said there.
     */
    private fun deviceKey(chat: String, sender: String, device: String, left: Boolean = true): Signer? {
        val own = accountKey.takeIf { sender == userId }
        val name = "device $chat $sender $device"
        fun member() = people[chat]?.firstOrNull { it.id == sender }
        fun gone() = former[chat]?.firstOrNull { it.id == sender }
        // Someone never met here is pinned first, by catching up; one who has left never is.
        if (store.pin(sender) == null && gone() == null) sync(chat)
        var answered = false
        for (look in 0 until 2) {
            val person = member()
            if (person != null && person.devices.any { it.id == device }) {
                val pin = store.pin(sender)
                val signer = signerOf(person, device, pin, own, crypto.verify)
                if (signer != null || person.accountKey == null || person.accountKey == pin?.key || person.accountKey == pin?.waiting) {
                    return signer
                }
                // Their keys were replaced and this device has not caught up (E2E-45): catching up takes the new one, or has it wait.
                sync(chat)
                return signerOf(person, device, store.pin(sender), own, crypto.verify)
            }
            if (look == 0) {
                if (name in missing) return null
                answered = server.read(chat, NO_STEPS) != null
            }
        }
        // Only an answered read says it is not listed: with no connection nothing is known.
        fun notListed(): Signer? = null.also { if (answered) missing.add(name) }
        if (!left || member() != null || !isGroup(chat)) return notListed()
        if (gone()?.devices?.none { it.id == device } != false) http.former(chat)?.let { former[chat] = it }
        return gone()?.let { signerOf(it, device, store.pin(sender), own, crypto.verify) } ?: notListed()
    }

    /** [fits]: whether a key opens what it is wanted for, which one handed over must do before it is kept (E2E-86). */
    private fun contentKey(chat: String, number: Long, fits: (ByteArray) -> Boolean): ByteArray? {
        keys.contentKey(chat, number)?.let { return it }
        val name = "key $chat $number"
        if (name in missing) return null
        fromBackup(chat)
        keys.contentKey(chat, number)?.let { return it }
        var noneHanded = false
        take(chat, number, fits) { noneHanded = true }?.let { return it }
        sync(chat)
        // One that was handed over and did not fit this message may fit the next.
        return keys.contentKey(chat, number).also { if (it == null && noneHanded) missing.add(name) }
    }

    /** Asks again for what was not there: after a new connection, or when the chat's keys have changed. */
    fun lookAgain() = missing.clear()

    /** Adds a key to the person's backup; one that could not be added is tried again at the next chance (E2E-32). */
    private fun backUp(chat: String, number: Long) {
        val mark = "saved:$chat:$number"
        if (keys.note(mark) != null) return
        val key = keys.contentKey(chat, number) ?: return
        val row = JSONObject().put("conversation", chat).put("number", number)
            .put("sealed", base64(sealRow(identity.backupKey, userId, chat, number, key)))
        val body = JSONObject().put("accountKey", accountKey).put("keys", JSONArray().put(row))
        if (send("POST", "/api/keys/content", body.toString()).ok) keys.saveNote(mark, "1")
    }

    /** The keys of this chat that the person's other devices have put in their backup. */
    private fun fromBackup(chat: String) {
        for (row in rows(send("GET", "/api/keys/content/${safe(chat)}", null), "keys")) {
            val number = (row.opt("number") as? Number)?.toLong() ?: continue
            if (keys.contentKey(chat, number) != null) continue
            // One not sealed under this key is passed over.
            val sealed = (row.opt("sealed") as? String)?.let(::unbase64) ?: continue
            val key = openRow(identity.backupKey, userId, chat, number, sealed) ?: continue
            keys.keep(chat, number, key)
            keys.saveNote("saved:$chat:$number", "1")
        }
    }

    /**
     * Seals to each of the others the keys they have no copy of. In a group only to those its list names, under the key it holds,
     * and from their first number on (E2E-82, E2E-86). What is not sent is tried again next time.
     */
    private fun give(chat: String, newest: Long, list: KeyList?) {
        val everyone = people[chat].orEmpty()
        for (person in everyone.filter { it.id != userId }) {
            val entry = list?.people?.get(person.id)
            if (isGroup(chat) && entry == null) continue
            giveTo(chat, newest, person, entry)
        }
    }

    private fun giveTo(chat: String, newest: Long, person: ChatPerson, entry: ListEntry?) {
        val absent = "absent:$chat:${person.id}"
        // Remembered, to say so once they have come and been given the keys.
        if (person.accountKey == null) {
            keys.saveNote(absent, "1")
            return
        }
        // Never past the newest there is, whatever range the server says.
        val lacks = person.lacks.asSequence().flatMap { maxOf(it.first, entry?.first ?: 1L)..minOf(it.last, newest) }
        if (lacks.none()) return
        val pin = store.pin(person.id)
        if (entry != null && entry.key != pin?.key) return
        val recipient = givable(person, pin, crypto.verify) ?: return
        // A device that joined since holds only the newer ones itself: the rest are in the person's backup.
        if (lacks.any { keys.contentKey(chat, it) == null }) fromBackup(chat)
        val handed = JSONArray()
        for (number in lacks) {
            if (handed.length() == AT_ONCE) break
            val key = keys.contentKey(chat, number) ?: continue
            val out = sealKey(crypto.hpke, recipient, HandedRow(chat, person.id, number), key, crypto.sign(identity.deviceSecret))
            handed.put(JSONObject().put("number", number).put("sealed", base64(out.sealed)).put("signature", base64(out.signature)))
        }
        if (handed.length() == 0) return
        val body = JSONObject().put("to", person.id).put("accountKey", person.accountKey).put("keys", handed)
        if (send("POST", "/api/keys/handover/${safe(chat)}", body.toString()).ok && keys.note(absent) == "1") {
            keys.saveNote(absent, "0")
            given.merge(chat, setOf(person.id)) { a, b -> a + b }
        }
    }

    /** The first key handed to this person for that number that [fits], kept; null: none does. [none]: none was handed over. */
    private fun take(chat: String, number: Long, fits: (ByteArray) -> Boolean, none: () -> Unit): ByteArray? {
        val answer = send("GET", "/api/keys/handover/${safe(chat)}", null)
        val handed = rows(answer, "keys").filter { (it.opt("number") as? Number)?.toLong() == number }
        if (answer.ok && handed.isEmpty()) none()
        for (row in handed) {
            val from = row.opt("from") as? String ?: continue
            val device = row.opt("device") as? String ?: continue
            val sealed = (row.opt("sealed") as? String)?.let(::unbase64) ?: continue
            val signature = (row.opt("signature") as? String)?.let(::unbase64) ?: continue
            // What one who has left handed over is not taken.
            val signer = deviceKey(chat, from, device, left = false) ?: continue
            val key = openKey(crypto.hpke, identity.accountSecret, HandedRow(chat, userId, number), HandedKey(sealed, signature),
                signer.key, crypto.verify)
            if (key == null || !fits(key)) continue
            store.keep(chat, number, key)
            return key
        }
        return null
    }

    /** Takes in what the person's other devices have kept of their pins; read before the first pin is used (E2E-60). */
    @Synchronized
    private fun follow(again: Boolean) {
        if (followed && !again) return
        val answer = send("GET", "/api/keys/pins", null)
        if (!answer.ok) return
        followed = true
        for (row in rows(answer, "pins")) {
            val about = row.opt("about") as? String ?: continue
            val sealed = (row.opt("sealed") as? String)?.let(::unbase64) ?: continue
            // Changed, or not sealed under this key: passed over.
            val remote = openPin(identity.backupKey, userId, about, sealed) ?: continue
            there[about] = sharedPin(remote)
            keys.savePin(about, merge(keys.pin(about), remote))
            // Who the other one of that chat is, as another of the person's devices first saw it (E2E-70).
            val chat = remote.chat
            if (chat != null && keys.peer(chat) == null) keys.savePeer(chat, about)
        }
    }

    /** Sends what the server does not have yet; one not sent is tried again at the next chance. */
    private fun sendPin(person: String, pin: Pin) {
        val plain = sharedPin(pin)
        // A row about oneself is worth keeping only for the keys had before.
        if ((person == userId && pin.earlier.isEmpty()) || there[person] == plain) return
        val body = JSONObject().put("accountKey", accountKey).put("sealed", base64(sealPin(identity.backupKey, userId, person, pin)))
        if (send("PUT", "/api/keys/pins/${safe(person)}", body.toString()).ok) there[person] = plain
    }

    /** The other person of a chat as the server describes them now, with what this device has pinned of them; null: no answer. */
    private fun otherOf(chat: String): String? {
        val read = server.read(chat, NO_STEPS) ?: return null
        // A mark made on another device since shows here.
        follow(again = true)
        val other = otherPerson(store, chat, userId, read.people) ?: return null
        val (pin, change) = look(store.pin(other.id), other.accountKey)
        if (pin != null) store.savePin(other.id, pin.copy(chat = chat))
        // Seen here first, so the next catching up would find nothing new to say.
        if (change == Change.CHANGED) changed.merge(chat, setOf(other.id)) { a, b -> a + b }
        return other.id
    }

    private fun numberWith(id: String, key: String) = safetyNumber(Side(userId, accountKey), Side(id, key))

    fun safety(chat: String): Safety? = otherOf(chat)?.let(::about)

    /** What this device has of a person's key, met or not. */
    fun about(person: String): Safety {
        val pin = store.pin(person) ?: return Safety(null, false, null)
        return Safety(numberWith(person, pin.key), pin.verified, pin.waiting?.let { numberWith(person, it) })
    }

    /** Marks the other person of a chat verified, for the number that was compared; null takes the mark away (E2E-58). */
    fun verify(chat: String, number: String?) {
        mark(otherOf(chat) ?: return, number)
    }

    /** The same for a person, as a group's information does (E2E-105). */
    fun mark(person: String, number: String?) {
        val pin = store.pin(person) ?: return
        if (number == null) store.savePin(person, pin.copy(verified = false, mark = pin.mark + 1))
        else if (pin.waiting == null && numberWith(person, pin.key) == number) {
            store.savePin(person, pin.copy(verified = true, mark = pin.mark + 1))
        }
    }

    /** The key of one message, which opens it and no other, not its files: what a report hands over (E2E-52, E2E-79). */
    fun reportKey(chat: String, sender: String, clientId: String, sealed: Envelope64): String? {
        val signer = deviceKey(home(chat), sender, sealed.device) ?: return null
        val key = contentKey(home(chat), sealed.keyNumber) {
            openSealed(it, signer, chat, sender, clientId, sealed, crypto.verify) != null
        } ?: return null
        return base64(messageKey(key, sender, clientId))
    }

    /** Takes a verified person's changed key, the one whose number was shown (E2E-59). */
    fun take(person: String, number: String) {
        val pin = store.pin(person) ?: return
        val waiting = pin.waiting ?: return
        if (numberWith(person, waiting) == number) store.savePin(person, approve(pin))
    }

    /** The same, for the other one of a one-to-one chat. */
    fun approve(chat: String, number: String) {
        take(otherOf(chat) ?: return, number)
    }

    private fun rows(answer: Answer, name: String): List<JSONObject> {
        if (!answer.ok) return emptyList()
        val all = try {
            JSONObject(answer.body).optJSONArray(name)
        } catch (_: JSONException) {
            null
        } ?: return emptyList()
        return (0 until all.length()).mapNotNull(all::optJSONObject)
    }

    /** An id is a name, never more of a path. */
    private fun safe(id: String) = id.filter { it.isLetterOrDigit() || it == '-' }
}
