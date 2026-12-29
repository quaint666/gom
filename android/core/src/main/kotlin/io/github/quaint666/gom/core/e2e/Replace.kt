package io.github.quaint666.gom.core.e2e

import io.github.quaint666.gom.core.Answer
import io.github.quaint666.gom.core.Failure
import io.github.quaint666.gom.core.carriesRecoveryKey
import io.github.quaint666.gom.core.items
import io.github.quaint666.gom.core.thread.ThreadMessage
import java.io.IOException
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/** A key number no chat has reached: asking for the steps after it brings the people and none. */
private const val NO_STEPS = Int.MAX_VALUE.toLong()
private const val KEY_BYTES = 32

/** The answers after which the server may or may not have taken the request: what was made for it is kept until that is known. */
private val UNKNOWN = setOf("network", "server", "unauthorized", "unknown")

/**
 * The new keys of one replacement, the same for every try, so the recovery key the person saved stays the right one. In memory
 * only until they are sent (E2E-114).
 */
class Replacement internal constructor(val new: NewKey, internal val replaces: String) {
    internal var held: HeldPackage? = null
}

sealed interface Begun {
    class Ready(val replacement: Replacement) : Begun
    class Failed(val failure: Failure) : Begun
}

sealed interface Replaced {
    /** With a backup code used, the one that takes its place. */
    class Done(val backupCode: String?) : Replaced
    /** Keys were replaced elsewhere meanwhile: the recovery key just saved opens nothing (E2E-24). */
    data object Unused : Replaced
    class Failed(val failure: Failure) : Replaced
}

/** Thrown to stop at an answer of the server's that is not the replacement's own. */
private class Stopped(val failure: Failure) : Exception()

private class Gathered(val keys: JSONArray, val unreadable: JSONArray, val pins: JSONArray, val self: Pin)

private class Wanted(val chat: String, val number: Long, var key: ByteArray?)

/**
 * Replacing a person's keys for a lost or stolen device (docs/encryption.md §6), from a phone that holds them, the web's
 * `replace.ts`: catch up, gather every key and pin this person can open, seal them again under new keys, and send it all as one
 * request. Nothing is thrown away until the server has taken it. [catchUp] brings this phone up to a chat's keys. Blocks: never on
 * the main thread.
 */
class KeyReplacement(private val keys: PhoneKeys, private val crypto: E2eCrypto,
    private val send: (method: String, path: String, json: String?) -> Answer, private val catchUp: (chat: String) -> Unit,
    private val random: Random = secureRandom, private val now: () -> Long = System::currentTimeMillis) {

    private val devices = DeviceKeys(keys, crypto, send, now)

    fun begin(userId: String): Begun = guarded({ Begun.Failed(it) }) {
        val kept = devices.identity(userId)
        val replaces = get("/api/keys" + (kept?.let { "?device=${it.deviceId}" } ?: "")).opt("accountKey") as? String
        if (kept == null || replaces == null) return@guarded Begun.Failed(Failure("no_keys"))
        val identity = devices.newDevice(userId, random(KEY_BYTES), random(KEY_BYTES))
        Begun.Ready(Replacement(NewKey(newRecoveryKey(random), identity), replaces))
    }

    /** Sends everything, once the recovery key is saved and checked (E2E-65). */
    fun finish(userId: String, replacement: Replacement, password: String, newPassword: String, code: String?): Replaced =
        guarded({ Replaced.Failed(it) }) {
            val old = devices.identity(userId) ?: return@guarded Replaced.Failed(Failure("no_keys"))
            val server = get("/api/keys?device=${old.deviceId}")
            // Keys the server no longer matches are not used to catch up (E2E-25); what they hold is carried all the same.
            val current = server.opt("accountKey") == publicOf(old.accountSecret)
            val new = replacement.new
            val gathered = gather(userId, old, current, new.identity)

            val body = setUpBody(new, crypto, random)
            val request = JSONObject(body.toString())
            val held = replacement.held ?: crypto.newPackage(new.identity).also { replacement.held = it }
            val encryption = base64(crypto.hpke.publicKey(encryptionSeed(new.identity.accountSecret)))
            request.put("password", password).put("newPassword", newPassword).put("replaces", replacement.replaces)
                .put("encryptionKey", encryption)
                .put("encryptionCertificate", base64(crypto.sign(new.identity.accountSecret)(encryptionKeyClaim(userId, encryption))))
                .put("device", JSONObject(body.getJSONObject("device").toString()).put("keyPackage", base64(held.published)))
                .put("keys", gathered.keys).put("unreadable", gathered.unreadable).put("pins", gathered.pins)
            code?.let { request.put("code", it) }
            if (carriesRecoveryKey(request)) return@guarded Replaced.Failed(Failure("recovery_key"))

            // Kept before it is sent, with the package's private half: a friend may add this device by it at once.
            devices.saveNext(NextKeys(new.identity, MadePackage(held, now()), gathered.self))
            val answer = send("POST", "/api/keys/replace", request.toString())
            if (answer.ok) {
                devices.takeNext()
                return@guarded Replaced.Done(backupCode(answer))
            }
            val failure = Failure.of(answer)
            if (failure.code !in UNKNOWN) devices.dropNext()
            if (failure.code == "keys_changed") Replaced.Unused else Replaced.Failed(failure)
        }

    private fun backupCode(answer: Answer): String? = try {
        JSONObject(answer.body).opt("backupCode") as? String
    } catch (_: JSONException) {
        null
    }

    /**
     * Everything the person can open, sealed again for [next]. [current]: this phone's keys are still the person's, so it can
     * catch up first.
     */
    private fun gather(userId: String, old: Identity, current: Boolean, next: Identity): Gathered {
        val chats = directChats()
        // A chat that takes no step of ours still gives the keys it has; no answer stops everything.
        if (current) chats.forEach { chat ->
            catchUp(chat)
            people(chat)
        }

        val found = LinkedHashMap<String, Wanted>()
        fun take(chat: String, number: Long, from: () -> ByteArray?) {
            val wanted = found.getOrPut("$chat:$number") { Wanted(chat, number, keys.contentKey(chat, number)) }
            if (wanted.key == null) wanted.key = from()
        }

        every("/api/keys/content") { row ->
            val chat = row.getString("conversation")
            val number = row.getLong("number")
            take(chat, number) { unbase64(row.getString("sealed"))?.let { openRow(old.backupKey, userId, chat, number, it) } }
        }

        val about = follow(userId, old.backupKey)
        // A handed key is a claim: every one for a number that nothing above has.
        val handed = LinkedHashMap<String, MutableList<ByteArray>>()
        val read = HashMap<String, List<ChatPerson>>()
        every("/api/keys/handover") { row ->
            val chat = row.getString("conversation")
            val number = row.getLong("number")
            take(chat, number) { null }
            val name = "$chat:$number"
            if (found.getValue(name).key == null) {
                val from = row.getString("from")
                val sender = read.getOrPut(chat) { peopleIfStillIn(chat) }.firstOrNull { it.id == from }
                val signer = sender?.let { signerOf(it, row.getString("device"), keys.pin(from), null, crypto.verify) }
                val sealed = unbase64(row.getString("sealed"))
                val signature = unbase64(row.getString("signature"))
                if (signer != null && sealed != null && signature != null) {
                    openKey(crypto.hpke, old.accountSecret, HandedRow(chat, userId, number), HandedKey(sealed, signature), signer.key,
                        crypto.verify)?.let { key ->
                        val claims = handed.getOrPut(name) { mutableListOf() }
                        if (claims.none { it.contentEquals(key) }) claims.add(key)
                    }
                }
            }
        }
        // Where they differ, only one that opens something of its number is carried (E2E-86): the backup keeps the first for good.
        for ((name, claims) in handed) {
            val wanted = found.getValue(name)
            wanted.key = claims.singleOrNull() ?: opening(wanted.chat, wanted.number, claims)
        }

        // What this phone holds and neither of those has.
        for (chat in chats) {
            val newest = people(chat).number
            for (number in 1..newest) if (keys.contentKey(chat, number) != null) take(chat, number) { null }
            keys.peer(chat)?.let(about::add)
        }

        val carried = JSONArray()
        val unreadable = JSONArray()
        for (wanted in found.values) {
            val row = JSONObject().put("conversation", wanted.chat).put("number", wanted.number)
            val key = wanted.key
            if (key == null) unreadable.put(row)
            else carried.put(row.put("sealed", base64(sealRow(next.backupKey, userId, wanted.chat, wanted.number, key, random))))
        }

        // The person's own row: the keys they had before, so that their other devices still check what was signed under them.
        val mine = keys.pin(userId)
        val key = publicOf(next.accountSecret)
        val before = mine?.let { it.earlier + it.key }.orEmpty() + publicOf(old.accountSecret)
        val self = Pin(key, earlier = before.distinct().filter { it != key }, mark = (mine?.mark ?: 0) + 1)
        val pins = JSONArray()
        fun seal(person: String, pin: Pin) {
            pins.put(JSONObject().put("about", person).put("sealed", base64(sealPin(next.backupKey, userId, person, pin, random))))
        }
        seal(userId, self)
        about.remove(userId)
        for (person in about) keys.pin(person)?.let { seal(person, it) }
        return Gathered(carried, unreadable, pins, self)
    }

    /** Takes in the pins the person's other devices have kept, and says who they are about (E2E-68). */
    private fun follow(userId: String, backupKey: ByteArray): MutableSet<String> {
        val about = LinkedHashSet<String>()
        for (row in get("/api/keys/pins").getJSONArray("pins").items().filterIsInstance<JSONObject>()) {
            val person = row.getString("about")
            about.add(person)
            // Changed, or not sealed under this key: passed over.
            val remote = unbase64(row.getString("sealed"))?.let { openPin(backupKey, userId, person, it) } ?: continue
            keys.savePin(person, merge(keys.pin(person), remote))
            val chat = remote.chat
            if (chat != null && keys.peer(chat) == null) keys.savePeer(chat, person)
        }
        return about
    }

    /** The one of these keys that opens a message of this number; null where none does, or no message of it is left. */
    private fun opening(chat: String, number: Long, claims: List<ByteArray>): ByteArray? {
        val people = people(chat).people
        var before: Long? = null
        while (true) {
            val page = get("/api/conversations/${safe(chat)}/messages" + (before?.let { "?before=$it" } ?: ""))
            val messages = page.getJSONArray("messages").items().filterIsInstance<JSONObject>().mapNotNull(ThreadMessage::of)
            for (message in messages) {
                val sealed = message.envelope?.takeIf { it.keyNumber == number } ?: continue
                val sender = people.firstOrNull { it.id == message.senderId } ?: continue
                val signer = signerOf(sender, sealed.device, keys.pin(sender.id), null, crypto.verify) ?: continue
                claims.firstOrNull {
                    openSealed(it, signer, chat, message.senderId, message.clientId, sealed, crypto.verify) != null
                }?.let { return it }
            }
            if (page.opt("hasMore") != true || messages.isEmpty()) return null
            before = messages.first().seq
        }
    }

    private fun directChats(): List<String> = JSONArray(answered("/api/conversations").body).items().filterIsInstance<JSONObject>()
        .filter { it.opt("kind") == "direct" }.map { it.getString("id") }

    private fun people(chat: String): ServerChat =
        HttpKeyServer(send).parse(get(peopleOf(chat))) ?: throw Stopped(Failure("server"))

    /** None of a group since left: what was handed there stays on record, but its people are no longer this person's to ask about. */
    private fun peopleIfStillIn(chat: String): List<ChatPerson> =
        if (send("GET", peopleOf(chat), null).status == 404) emptyList() else people(chat).people

    private fun peopleOf(chat: String) = "/api/keys/chats/${safe(chat)}?after=$NO_STEPS"

    /** Every row of a list the server gives a page at a time. */
    private fun every(path: String, take: (JSONObject) -> Unit) {
        var after = ""
        while (true) {
            val page = get(path + after)
            val rows = page.getJSONArray("keys").items().filterIsInstance<JSONObject>()
            rows.forEach(take)
            val last = rows.lastOrNull()
            if (page.opt("more") != true || last == null) return
            after = "?after=${safe(last.getString("conversation"))}&number=${last.getLong("number")}"
        }
    }

    private fun answered(path: String): Answer =
        send("GET", path, null).also { if (!it.ok) throw Stopped(Failure.of(it)) }

    private fun get(path: String): JSONObject = JSONObject(answered(path).body)

    private fun publicOf(accountSecret: ByteArray) = base64(crypto.publicKey(accountSecret))

    /** An id is a name, never more of a path. */
    private fun safe(id: String) = id.filter { it.isLetterOrDigit() || it == '-' }

    /** An answer that cannot be read, or keys that cannot be: nothing is sent, and nothing is said of why. */
    private fun <T> guarded(failed: (Failure) -> T, work: () -> T): T = try {
        work()
    } catch (e: Stopped) {
        failed(e.failure)
    } catch (_: JSONException) {
        failed(Failure("server"))
    } catch (_: IllegalArgumentException) {
        failed(Failure("server"))
    } catch (_: IOException) {
        failed(Failure("unknown"))
    } catch (_: MlsRefused) {
        failed(Failure("unknown"))
    }
}
