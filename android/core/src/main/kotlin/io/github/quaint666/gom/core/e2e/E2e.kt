package io.github.quaint666.gom.core.e2e

import java.util.concurrent.ConcurrentHashMap
import io.github.quaint666.gom.core.Answer
import java.io.IOException
import org.json.JSONException
import org.json.JSONObject

/** What the key work needs of the MLS library. */
interface E2eCrypto : DeviceCrypto {
    val verify: Verify
    val hpke: Hpke
    fun sign(secret: ByteArray): Sign
    fun mls(identity: Identity): ChatMls
}

/** How long a start stands for the first connection's. */
private const val STARTED_MS = 30_000L

/**
 * This phone's encrypted chats, for whoever is signed in: whether the server still knows this device, then [Session]'s work. Every
 * call blocks, never on the main thread, and none throws for what a server, a disk or a message can do: it says it could not.
 */
class E2e(private val keys: PhoneKeys, private val send: (method: String, path: String, json: String?) -> Answer,
    private val crypto: E2eCrypto = PhoneCrypto, private val refreshDays: () -> Long? = { null },
    private val now: () -> Long = System::currentTimeMillis, words: WordStore? = null,
    /** An answer just had by another, so that [start] does not ask for it again. */
    private val handed: (path: String) -> Answer? = { null },
    /** The group of a thread, by the chat list as kept; anything else is its own. */
    private val listed: (chat: String) -> String? = { null }) {

    /** Threads and their groups as learnt since the list was kept. */
    private val adopted = ConcurrentHashMap<String, String>()

    /** [thread] is a thread of [group]: it has no keys of its own, so its group's are used; what is signed names the thread. */
    fun adopt(thread: String, group: String) {
        adopted[thread] = group
    }

    /** Where the keys of [chat] are. */
    fun home(chat: String): String = adopted[chat] ?: listed(chat) ?: chat

    private val shelf = words?.let { Shelf(keys, it) }
    /** What has come off the shelf since the app started, so that a screen can ask as it is drawn. */
    private val shelved = ConcurrentHashMap<Shelved, Opened>()

    @Volatile
    private var session: Session? = null

    /** Whether this phone holds [userId]'s keys: without them nothing is opened or written in an encrypted chat. */
    fun holds(userId: String): Boolean = attempt(false) { DeviceKeys(keys, crypto, send, now).identity(userId) != null }

    /** Signed out or wiped: nothing opened stays in memory. */
    @Synchronized
    fun forget() {
        session = null
        shelved.clear()
    }

    /**
     * Asks whether the server still knows this device, at each start and each new connection. One removed elsewhere wipes its keys
     * (E2E-15); one whose keys the server no longer matches keeps them and does not use them (E2E-25); another person's go (E2E-26).
     * False while nothing may be done with them.
     */
    /** When [start] last succeeded, by [now]; 0 once that has stood in for another. */
    private var startedAt = 0L

    /**
     * For the first connection after opening: a [start] that has just succeeded, run for the first message opened, stands for
     * it, so that nothing is asked or sent twice (PLT-57). Every later connection starts anew.
     */
    @Synchronized
    fun connected(userId: String): Boolean {
        val just = session?.identity?.userId == userId && startedAt != 0L && now() - startedAt < STARTED_MS
        startedAt = 0L
        return just || start(userId)
    }

    @Synchronized
    fun start(userId: String): Boolean = attempt(false) {
        if (session?.identity?.userId != userId) session = null
        keys.belongTo(userId)
        val deviceKeys = DeviceKeys(keys, crypto, send, now)
        val identity = deviceKeys.identity(userId) ?: return@attempt false
        val path = "/api/keys?device=${identity.deviceId}"
        val answer = handed(path) ?: send("GET", path, null)
        if (!answer.ok) return@attempt false
        val body = try {
            JSONObject(answer.body)
        } catch (_: JSONException) {
            return@attempt false
        }
        val device = body.opt("device") as? String
        if (device == "removed") {
            session = null
            keys.wipe()
            return@attempt false
        }
        if (body.opt("accountKey") != base64(crypto.publicKey(identity.accountSecret)) ||
            (device != "known" && !deviceKeys.join(identity).ok)) {
            session = null
            return@attempt false
        }
        // The one there is stays, with what it has opened, unless the keys are others.
        val next = session?.takeIf { it.identity.deviceId == identity.deviceId } ?: Session(identity, keys, send, crypto, refreshDays, now, ::home)
        next.lookAgain()
        next.publish()
        session = next
        startedAt = now()
        true
    }

    @Synchronized
    private fun session(userId: String): Session? {
        val held = attempt(null) { DeviceKeys(keys, crypto, send, now).identity(userId) }
        // Also after the keys were replaced: another device of the same person's.
        if (held == null || session?.identity?.deviceId != held.deviceId || session?.identity?.userId != userId) start(userId)
        return session?.takeIf { held != null && holds(userId) }
    }

    /** [code] is the failure to show or to wait on. */
    fun seal(userId: String, chat: String, clientId: String, content: Content, replyTo: String?,
        files: List<FileRef> = emptyList(), revision: Int = 0, group: Boolean = false): Sealing =
        sealing(userId) {
            if (group) it.group(home(chat))
            it.seal(chat, clientId, content, replyTo, files, revision)
        }

    fun sealReaction(userId: String, chat: String, messageId: String, emoji: String, group: Boolean = false): Sealing =
        sealing(userId) {
            if (group) it.group(home(chat))
            it.sealReaction(chat, messageId, emoji)
        }

    /** Catches up with a chat before a file is sealed for it (a group's keys are made if it has none): null, or why nothing may be. */
    fun ready(userId: String, chat: String, group: Boolean): String? = (sealing(userId) {
        if (group) it.group(home(chat))
        it.ready(chat)
    } as? Sealing.Refused)?.code

    fun openReaction(userId: String, chat: String, messageId: String, reactor: String, keyNumber: Long, device: String,
        sealed: String, signature: String, allowed: List<String>): String? {
        val which = reactionKey(reactor, keyNumber, device, sealed, signature)
        storedReaction(userId, chat, messageId, which)?.takeIf { it in allowed }?.let { return it }
        return attempt(null) {
            session(userId)?.openReaction(chat, messageId, reactor, keyNumber, device, sealed, signature, allowed)
                ?.also { shelf?.saveReaction(chat, messageId, which, it) }
        }
    }

    /** A reaction opened before and kept on the phone, with no request to the server (MSG-66). Reads the disk. */
    fun storedReaction(userId: String, chat: String, messageId: String, reactor: String, keyNumber: Long, device: String,
        sealed: String, signature: String): String? =
        storedReaction(userId, chat, messageId, reactionKey(reactor, keyNumber, device, sealed, signature))

    private fun storedReaction(userId: String, chat: String, messageId: String, which: String): String? = attempt(null) {
        if (!holds(userId)) return@attempt null
        shelf?.loadReactions(chat, messageId)?.get(which)
    }

    /** Everything a reaction is, so that a changed one is opened anew. */
    private fun reactionKey(reactor: String, keyNumber: Long, device: String, sealed: String, signature: String) =
        listOf(reactor, keyNumber.toString(), device, sealed, signature).joinToString("\n")

    private fun sealing(userId: String, work: (Session) -> Sealing): Sealing = attempt<Sealing>(Sealing.Refused("chat_blocked")) {
        val ready = session(userId) ?: return@attempt Sealing.Refused(if (holds(userId)) "network" else "chat_encrypted")
        work(ready)
    }

    /** Without waiting for anything: it is read as a screen is drawn. */
    fun peek(userId: String, chat: String, sender: String, clientId: String, sealed: Envelope64): Opened? =
        session?.takeIf { it.identity.userId == userId }?.peek(chat, sender, clientId, sealed)
            ?: shelved[Shelved(userId, chat, sender, clientId, sealed)]

    /** What was opened before and kept on the phone, with no request to the server; null where the message is still to open. */
    fun stored(userId: String, chat: String, sender: String, clientId: String, sealed: Envelope64): Opened? = attempt(null) {
        val shelf = shelf ?: return@attempt null
        if (!holds(userId)) return@attempt null
        val kept = shelf.load(chat, sender, clientId, sealed) ?: return@attempt null
        // An older edit than one already seen is refused, kept or not (E2E-41).
        if (!current(keys, chat, sender, clientId, kept.content, sealed.revision)) return@attempt null
        kept.also { shelved[Shelved(userId, chat, sender, clientId, sealed)] = it }
    }

    fun open(userId: String, chat: String, sender: String, clientId: String, sealed: Envelope64, group: Boolean = false): Opened? =
        stored(userId, chat, sender, clientId, sealed) ?: attempt(null) {
            val ready = session(userId)
            if (group) ready?.group(home(chat))
            ready?.open(chat, sender, clientId, sealed)?.also { shelf?.save(chat, sender, clientId, sealed, it) }
        }

    /** Catches up with a chat and hands over what the other lacks; what there is to tell of it. */
    fun sync(userId: String, chat: String): ChatNews = attempt(ChatNews(emptyList(), emptyList())) {
        val ready = session(userId) ?: return@attempt ChatNews(emptyList(), emptyList())
        ready.sync(chat)
        ready.news(chat)
    }

    /** What was not found while opening is asked for again: the chat's keys have changed (E2E-119). */
    fun lookAgain() = session?.lookAgain() ?: Unit

    /** Catches up with a chat and leaves what there is to tell of it for the chat's own screen. */
    fun catchUp(userId: String, chat: String): Unit = attempt(Unit) { session(userId)?.sync(chat) }

    /**
     * A group's keys, brought up to date, and where this device stands with them; [letIn]: members to list (E2E-83). Null when it
     * cannot be told. This makes none: only sealing does (E2E-107).
     */
    fun group(userId: String, chat: String, letIn: List<String> = emptyList()): GroupKeys? = attempt(null) {
        val ready = session(userId) ?: return@attempt null
        ready.group(chat)
        ready.standing(chat, letIn)
    }

    /** Starts a stuck chat's keys again, after the person has said they are sure (E2E-89). */
    fun restart(userId: String, chat: String) = attempt(Unit) { session(userId)?.restart(chat) ?: Unit }

    /** The lines a group's thread says, in no order. */
    fun lines(userId: String, chat: String): List<KeyLine> = attempt(emptyList()) { session(userId)?.lines(chat).orEmpty() }

    /** Whom a group's keys are for, with their safety numbers (E2E-105). */
    fun members(userId: String, chat: String): List<Pair<String, Safety>> =
        attempt(emptyList()) { session(userId)?.members(chat).orEmpty() }

    /** Marks a person verified for the number compared; null takes the mark away. */
    fun mark(userId: String, person: String, number: String?) = attempt(Unit) { session(userId)?.mark(person, number) ?: Unit }

    /** What [sync] has found to tell of a chat, taken. */
    fun news(chat: String): ChatNews = session?.news(chat) ?: ChatNews(emptyList(), emptyList())

    /** A member adds or approves someone: in a group with keys they are listed in the same act (E2E-83). */
    fun <T> adding(chat: String, act: () -> T): T {
        var done: Result<T>? = null
        val once = { (done ?: runCatching(act).also { done = it }).getOrThrow() }
        return attempt(null) { session?.adding(chat, once) } ?: once()
    }

    /** The conversation list as it now is: what was kept of a group that has left it goes (E2E-106). */
    fun listed(userId: String, chats: Set<String>) = attempt(Unit) {
        session?.takeIf { it.identity.userId == userId }?.left(chats) ?: Unit
    }

    /** What was verified or waits of a person in a group. */
    fun about(person: String): Safety? = attempt(null) { session?.about(person) }

    fun take(person: String, number: String) = attempt(Unit) { session?.take(person, number) ?: Unit }

    fun safety(userId: String, chat: String): Safety? = attempt(null) { session(userId)?.safety(chat) }

    fun verify(userId: String, chat: String, number: String?) = attempt(Unit) { session(userId)?.verify(chat, number) ?: Unit }

    /** Null when this phone cannot open the message: then there is nothing to report it with. */
    fun reportKey(userId: String, chat: String, sender: String, clientId: String, sealed: Envelope64): String? =
        attempt(null) { session(userId)?.reportKey(chat, sender, clientId, sealed) }

    fun approve(userId: String, chat: String, number: String) = attempt(Unit) { session(userId)?.approve(chat, number) ?: Unit }

    /** A key that cannot be read or written, or a library's refusal: nothing was done, and nothing is said of why. */
    private fun <T> attempt(otherwise: T, work: () -> T): T = try {
        work()
    } catch (_: IOException) {
        otherwise
    } catch (_: MlsRefused) {
        otherwise
    }
}

private data class Shelved(val user: String, val chat: String, val sender: String, val clientId: String, val sealed: Envelope64)
