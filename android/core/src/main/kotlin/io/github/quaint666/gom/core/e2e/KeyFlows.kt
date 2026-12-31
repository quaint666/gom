package io.github.quaint666.gom.core.e2e

import io.github.quaint666.gom.core.Answer
import io.github.quaint666.gom.core.Failure
import io.github.quaint666.gom.core.carriesRecoveryKey
import io.github.quaint666.gom.shared.Lists
import java.security.MessageDigest
import java.util.Base64
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec
import org.json.JSONException
import org.json.JSONObject

private const val KEY_BYTES = 32
private const val STAMP_BYTES = 32

private fun codeForm(prefix: String) =
    Regex("^${Regex.escape(prefix)} ([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}) ([A-Za-z0-9_-]{43})$")

private val LINK_CODE = codeForm(Lists.LINK_CODE_PREFIX)
private val SHOWN_CODE = codeForm(Lists.LINK_SHOWN_PREFIX)

/** A code's request and its 32 bytes, or null when it is not of this [form]. */
private fun parseCode(form: Regex, code: String): Pair<String, ByteArray>? {
    val (id, text) = form.matchEntire(code)?.destructured ?: return null
    return try { id to Base64.getUrlDecoder().decode(text) } catch (_: IllegalArgumentException) { null }
}

/** Whether [code] is one a computer with the keys shows. */
fun isShownCode(code: String) = parseCode(SHOWN_CODE, code) != null

/** How this phone stands with its person's keys. */
sealed interface KeyState {
    data object Ready : KeyState
    /** No keys anywhere yet. */
    data object Setup : KeyState
    /** This phone needs the recovery key, or the keys from another device. */
    data object Enter : KeyState
    /** A replacement never arrived: the recovery key saved for it opens nothing, until that is read (E2E-24). */
    data object Unused : KeyState
    class Failed(val failure: Failure) : KeyState
}

/** A step's end. */
sealed interface KeyDone {
    data object Done : KeyDone
    /** What was typed is not the key: nothing was kept or sent. */
    data object Wrong : KeyDone
    /** The recovery key the person just saved opens nothing (E2E-24). */
    data object Unused : KeyDone
    class Failed(val failure: Failure) : KeyDone
}

/** A new recovery key with the keys it will open, sent only once the person says they saved it. In memory only (E2E-114). */
class NewKey(val recoveryKey: String, val identity: Identity) {
    /** When it was made: part of the name a password manager saves it under (E2E-3). */
    val made: Long = System.currentTimeMillis()
    /** What is sent, made at the first try: the server takes the same bytes again as the same setup (a lost answer). */
    internal var body: JSONObject? = null
}

/** What the server is given of new keys: public halves, and the rest sealed under the recovery key. */
internal fun setUpBody(new: NewKey, crypto: DeviceCrypto, random: Random): JSONObject = new.body ?: run {
    val identity = new.identity
    val sealed = sealBackup(parseRecoveryKey(new.recoveryKey)!!, identity.userId, identity.backupKey, identity.accountSecret, random)
    JSONObject().put("accountKey", base64(crypto.publicKey(identity.accountSecret))).put("wrappedKey", base64(sealed.wrappedKey))
        .put("data", base64(sealed.data)).put("device", JSONObject().put("id", identity.deviceId)
            .put("publicKey", base64(identity.devicePublic)).put("certificate", base64(identity.certificate)))
}.also { new.body = it }

/** The server's side of the person's keys; [backup] is null when there is none. */
class ServerKeys(val accountKey: String?, val backup: Backup?, val version: Int, val updatedAt: String?, val device: String)

/** A one-time pair for one linking request, by the MLS library. */
interface LinkCrypto {
    /** Public key, then secret key. */
    fun pair(seed: ByteArray): Pair<ByteArray, ByteArray>
    fun seal(publicKey: ByteArray, info: ByteArray, plain: ByteArray): ByteArray
    /** Null when it was not sealed to this key with this [info], or was altered. */
    fun open(secretKey: ByteArray, info: ByteArray, sealed: ByteArray): ByteArray?
}

/** What binds the two stamps of a scanned computer's code: its secret, and the public key this phone made for it. */
internal class Stamps(val secret: ByteArray, val publicKey: ByteArray)

/** A request this phone waits on, to be given the keys: of the code it shows (E2E-28), or of one it scanned (E2E-123). */
class LinkWait internal constructor(val id: String, val code: String, val seconds: Long, internal val secretKey: ByteArray,
    internal val stamps: Stamps? = null) {
    /** Handed out once by the server, so kept until it is taken in or refused. */
    internal var held: OpenedKeys? = null
}

/** A scanned code of one of this person's devices; nothing is sent until [KeyFlows.give] (E2E-21). */
class Offer(val id: String, val device: String, internal val publicKey: ByteArray)

sealed interface Scanned {
    class Found(val offer: Offer) : Scanned
    /** Not a Gom linking code: the camera goes on looking. */
    data object Other : Scanned
    class Failed(val failure: Failure) : Scanned
}

/** What came of asking a computer whose code was scanned. */
sealed interface LinkAsked {
    class Sent(val waiting: LinkWait) : LinkAsked
    /** Not such a code: the camera goes on looking. */
    data object Other : LinkAsked
    /** The code has run out, or another device scanned it first. */
    data object Gone : LinkAsked
    class Failed(val failure: Failure) : LinkAsked
}

sealed interface Received {
    data object Waiting : Received
    data object Done : Received
    /** The code has run out. */
    data object Gone : Received
    /** What came is not this person's keys, and nothing was kept. */
    data object Mismatch : Received
    class Failed(val failure: Failure) : Received
}

/**
 * What this phone does with its person's keys (docs/encryption.md §5, §6): the web's `keys/flow.ts` and `link/`. A secret never
 * goes to the server. Blocks: never on the main thread.
 */
class KeyFlows(private val devices: DeviceKeys, private val crypto: DeviceCrypto, private val link: LinkCrypto,
    private val send: (method: String, path: String, json: String?) -> Answer, private val random: Random = secureRandom) {

    /** Why the last request that answered with null was not answered. */
    var lastFailure = Failure("unknown")
        private set

    fun state(userId: String): KeyState {
        // A replacement whose answer never came: the server says which keys are the person's.
        devices.next(userId)?.let { next ->
            val now = read(next.deviceId) ?: return KeyState.Failed(lastFailure)
            if (now.accountKey != publicOf(next.accountSecret)) return KeyState.Unused
            devices.takeNext()
        }
        val kept = devices.identity(userId)
        val server = read(kept?.deviceId) ?: return KeyState.Failed(lastFailure)
        if (server.accountKey == null) return KeyState.Setup
        if (kept == null) return KeyState.Enter
        // Keys the server does not match are not used, and not thrown away until new ones are in place (E2E-25).
        if (server.device != "removed" && server.accountKey != publicOf(kept.accountSecret)) return KeyState.Enter
        if (server.device == "known") return KeyState.Ready
        // Also a removed device: the join is refused and wipes the keys.
        val joined = devices.join(kept)
        return when {
            joined.ok -> KeyState.Ready
            joined.error == "device_removed" || joined.error == "keys_changed" -> KeyState.Enter
            else -> KeyState.Failed(Failure.of(joined))
        }
    }

    /** The person has read that their saved key is not in use: the replacement that was not taken goes. */
    fun discard() = devices.dropNext()

    fun newKey(userId: String): NewKey =
        NewKey(newRecoveryKey(random), devices.newDevice(userId, random(KEY_BYTES), random(KEY_BYTES)))

    /** First setup: the keys and this device, in one request. */
    fun setUp(new: NewKey): KeyDone = sendNew("PUT", "/api/keys", new, body(new))

    /** The server's side now; starting over names its account key (E2E-16). Null with [lastFailure] when not answered. */
    fun current(): ServerKeys? = read(null)

    /** New keys for someone who has lost the recovery key, with their password. It replaces [replaces] and no others. */
    fun startOver(new: NewKey, replaces: String?, password: String): KeyDone {
        val body = JSONObject(body(new).toString()).put("password", password).put("replaces", replaces ?: JSONObject.NULL)
        if (carriesRecoveryKey(body)) return KeyDone.Failed(Failure("recovery_key"))
        return sendNew("POST", "/api/keys/reset", new, body)
    }

    /** 'Wrong' sends nothing: the key is tried here, against the backup the server holds (E2E-14). */
    fun restore(userId: String, typed: String): KeyDone {
        val recovery = parseRecoveryKey(typed) ?: return KeyDone.Wrong
        val server = read(null) ?: return KeyDone.Failed(lastFailure)
        val (accountKey, backup) = server.held() ?: return KeyDone.Failed(Failure("no_keys"))
        val opened = openBackup(recovery, userId, backup) ?: return KeyDone.Wrong
        // The server's account key is what friends will compare: it must be the one this backup holds.
        if (accountKey != publicOf(opened.accountSecret)) return KeyDone.Failed(Failure("keys_changed"))
        return adopt(userId, opened)
    }

    /** Whether [typed] is the recovery key, changing nothing (E2E-17); null with [lastFailure] when not answered. */
    fun check(userId: String, typed: String): Boolean? {
        val recovery = parseRecoveryKey(typed) ?: return false
        val server = read(null) ?: return null
        return server.backup != null && openBackup(recovery, userId, server.backup) != null
    }

    /**
     * A new recovery key for the same keys: only the sealed backup key changes. Only from a phone whose keys are still the
     * person's, or the two halves would not match and nothing would open them.
     */
    fun replaceKey(userId: String, recoveryKey: String, password: String): KeyDone {
        val kept = devices.identity(userId) ?: return KeyDone.Failed(Failure("no_keys"))
        val server = read(kept.deviceId) ?: return KeyDone.Failed(lastFailure)
        val (accountKey, backup) = server.held() ?: return KeyDone.Failed(Failure("no_keys"))
        if (accountKey != publicOf(kept.accountSecret) || server.device != "known" || !fits(kept.backupKey, userId, backup.data))
            return KeyDone.Unused
        val wrapped = sealWrappedKey(parseRecoveryKey(recoveryKey)!!, userId, kept.backupKey, random)
        val body = JSONObject().put("password", password).put("accountKey", accountKey).put("wrappedKey", encode(wrapped))
            .put("data", encode(backup.data)).put("version", server.version)
        if (carriesRecoveryKey(body)) return KeyDone.Failed(Failure("recovery_key"))
        val answer = send("PUT", "/api/keys/backup", body.toString())
        return when {
            answer.ok -> KeyDone.Done
            answer.error == "keys_changed" || answer.error == "backup_changed" -> KeyDone.Unused
            else -> KeyDone.Failed(Failure.of(answer))
        }
    }

    /** A code to show, for a device that has the keys to scan. Null with [lastFailure] when not answered. */
    fun openLink(): LinkWait? {
        val (publicKey, secretKey) = link.pair(random(KEY_BYTES))
        val json = json(send("POST", "/api/keys/link", null)) ?: return null
        val id = json.optString("id")
        val code = "${Lists.LINK_CODE_PREFIX} $id ${Base64.getUrlEncoder().withoutPadding().encodeToString(publicKey)}"
        return LinkWait(id, code, json.optLong("seconds"), secretKey)
    }

    /**
     * A scanned computer's code: sends it this phone's public key, stamped with the code's secret, which goes nowhere (E2E-121).
     * [take] then accepts only keys stamped with it too.
     */
    fun ask(userId: String, code: String): LinkAsked {
        val (id, secret) = parseCode(SHOWN_CODE, code) ?: return LinkAsked.Other
        val (publicKey, secretKey) = link.pair(random(KEY_BYTES))
        val ask = publicKey + stamp(secret, Lists.LINK_ASK_LABEL, userId, id, publicKey)
        val answer = send("PUT", "/api/keys/link/$id/ask", JSONObject().put("ask", encode(ask)).toString())
        if (answer.error == "link_gone") return LinkAsked.Gone
        if (!answer.ok) return LinkAsked.Failed(Failure.of(answer))
        return LinkAsked.Sent(LinkWait(id, code, 0, secretKey, Stamps(secret, publicKey)))
    }

    /** Whether the other device has answered; what it sealed is taken only if it is this person's (E2E-22). */
    fun take(userId: String, waiting: LinkWait): Received {
        if (waiting.held == null) {
            val answer = send("GET", "/api/keys/link/${waiting.id}", null)
            if (answer.error == "link_gone") return Received.Gone
            val json = json(answer) ?: return Received.Failed(lastFailure)
            val sealed = (json.opt("sealed") as? String)?.let(::decode) ?: return Received.Waiting
            val ours = vouched(userId, waiting, sealed) ?: return Received.Mismatch
            val plain = link.open(waiting.secretKey, linkInfo(userId, waiting.id), ours)
            if (plain == null || plain.size != 2 * KEY_BYTES) return Received.Mismatch
            waiting.held = OpenedKeys(plain.copyOf(KEY_BYTES), plain.copyOfRange(KEY_BYTES, plain.size))
        }
        val held = waiting.held ?: return Received.Waiting
        val server = read(null) ?: return Received.Failed(lastFailure)
        val (accountKey, backup) = server.held() ?: return Received.Mismatch
        if (accountKey != publicOf(held.accountSecret) || !fits(held.backupKey, userId, backup.data)) return Received.Mismatch
        return when (val done = adopt(userId, held)) {
            KeyDone.Done -> Received.Done
            is KeyDone.Failed -> Received.Failed(done.failure)
            else -> Received.Mismatch
        }
    }

    /** What a scanned code asks for, on a device with the keys. */
    fun scanned(code: String): Scanned {
        val (id, publicKey) = parseCode(LINK_CODE, code) ?: return Scanned.Other
        val json = json(send("GET", "/api/keys/link/$id/device", null)) ?: return Scanned.Failed(lastFailure)
        return Scanned.Found(Offer(id, json.optString("device"), publicKey))
    }

    /** Sends this person's keys, sealed to the key in the code. */
    fun give(userId: String, offer: Offer): KeyDone {
        val kept = devices.identity(userId) ?: return KeyDone.Failed(Failure("no_keys"))
        val server = read(kept.deviceId) ?: return KeyDone.Failed(lastFailure)
        // Keys replaced or this device removed meanwhile: what it holds is not the person's any more.
        if (server.accountKey != publicOf(kept.accountSecret) || server.device != "known") return KeyDone.Failed(Failure("no_keys"))
        val sealed = link.seal(offer.publicKey, linkInfo(userId, offer.id), kept.accountSecret + kept.backupKey)
        val answer = send("PUT", "/api/keys/link/${offer.id}", JSONObject().put("sealed", encode(sealed)).toString())
        return if (answer.ok) KeyDone.Done else KeyDone.Failed(Failure.of(answer))
    }

    /** The sealed keys in an answer; for a scanned code, null unless stamped with its secret (E2E-123). */
    private fun vouched(userId: String, waiting: LinkWait, answer: ByteArray): ByteArray? {
        val stamps = waiting.stamps ?: return answer
        if (answer.size <= STAMP_BYTES) return null
        val sealed = answer.copyOf(answer.size - STAMP_BYTES)
        val expected = stamp(stamps.secret, Lists.LINK_ANSWER_LABEL, userId, waiting.id, stamps.publicKey, sealed)
        return if (MessageDigest.isEqual(expected, answer.copyOfRange(sealed.size, answer.size))) sealed else null
    }

    /** HMAC-SHA256 with a code's secret over a label, the person, the request and the parts (the web's `link/stamp.ts`). */
    private fun stamp(secret: ByteArray, label: String, userId: String, id: String, vararg parts: ByteArray): ByteArray {
        val mac = Mac.getInstance("HmacSHA256").apply { init(SecretKeySpec(secret, "HmacSHA256")) }
        mac.update("$label\n$userId\n$id\n".encodeToByteArray())
        parts.forEach(mac::update)
        return mac.doFinal()
    }

    private fun adopt(userId: String, opened: OpenedKeys): KeyDone {
        val joined = devices.adopt(userId, opened.accountSecret, opened.backupKey)
        return if (joined.ok) KeyDone.Done else KeyDone.Failed(Failure.of(joined))
    }

    private fun body(new: NewKey): JSONObject = setUpBody(new, crypto, random)

    private fun sendNew(method: String, path: String, new: NewKey, body: JSONObject): KeyDone {
        val answer = send(method, path, body.toString())
        return when {
            answer.ok -> { devices.keep(new.identity); KeyDone.Done }
            // Set up or replaced elsewhere, or this device removed: the key just saved opens nothing (E2E-24).
            answer.error == "keys_exist" || answer.error == "keys_changed" || answer.error == "device_removed" -> KeyDone.Unused
            else -> KeyDone.Failed(Failure.of(answer))
        }
    }

    private fun read(deviceId: String?): ServerKeys? {
        val json = json(send("GET", "/api/keys" + (deviceId?.let { "?device=$it" } ?: ""), null)) ?: return null
        val backup = json.optJSONObject("backup")
        val wrapped = (backup?.opt("wrappedKey") as? String)?.let(::decode)
        val data = (backup?.opt("data") as? String)?.let(::decode)
        return ServerKeys(json.opt("accountKey") as? String, if (wrapped == null || data == null) null else Backup(wrapped, data),
            backup?.optInt("version") ?: 0, backup?.opt("updatedAt") as? String, json.optString("device"))
    }

    private fun ServerKeys.held(): Pair<String, Backup>? = if (accountKey == null || backup == null) null else accountKey to backup

    /** The answer's object, or null with [lastFailure] said. */
    private fun json(answer: Answer): JSONObject? {
        if (!answer.ok) {
            lastFailure = Failure.of(answer)
            return null
        }
        return try {
            JSONObject(answer.body)
        } catch (_: JSONException) {
            lastFailure = Failure("server")
            null
        }
    }

    private fun publicOf(accountSecret: ByteArray) = encode(crypto.publicKey(accountSecret))

    private fun linkInfo(userId: String, id: String) = "gom/link/v1\n$userId\n$id".encodeToByteArray()

    private fun encode(bytes: ByteArray) = Base64.getEncoder().encodeToString(bytes)

    private fun decode(text: String): ByteArray? = try {
        Base64.getDecoder().decode(text)
    } catch (_: IllegalArgumentException) {
        null
    }
}
