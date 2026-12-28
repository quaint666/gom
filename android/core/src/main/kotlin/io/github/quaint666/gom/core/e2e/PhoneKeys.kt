package io.github.quaint666.gom.core.e2e

import io.github.quaint666.gom.core.Seal
import java.io.File
import java.io.IOException
import java.nio.ByteBuffer
import java.util.Base64
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/** This device's keys and its person's: what the web's key store holds for a person. Never log one, or anything holding one. */
class Identity(val userId: String, val deviceId: String, val deviceSecret: ByteArray, val devicePublic: ByteArray,
    val certificate: ByteArray, val accountSecret: ByteArray, val backupKey: ByteArray)

/** A key package this device made, and when (milliseconds). */
class MadePackage(val held: HeldPackage, val made: Long)

/** What a replacement makes this phone's once the server has taken it: its keys, its key package and the person's own pin. */
class NextKeys(val identity: Identity, val made: MadePackage, val self: Pin)

/** Something kept cannot be read. It says nothing of what. */
class KeysUnreadable : IOException("the keys cannot be read")

/**
 * The keys as this phone keeps them (E2E-113): one file for each thing, in [folder], which no backup reaches, each sealed with
 * [seal]. It is one person's at a time, and after [wipe] nothing is written until [belongTo] names one again. What cannot be
 * written or read throws, so that a key is never taken for absent. Blocks: never on the main thread.
 */
class PhoneKeys(private val folder: File, private val seal: Seal) : ChatKeyStore {

    /**
     * What each file held when it was last opened, by name, in memory only: [seal] is Android Keystore, slow for each use, and
     * opening one message reads several files. The file is still read each time, and only the same bytes are answered from here.
     */
    private val held = HashMap<String, Pair<ByteArray, ByteArray>>()
    /** Told as the keys go, so that what was opened with them goes too (MSG-66). */
    var wiped: () -> Unit = {}

    /** Another person's keys go first (E2E-26's rule, for a phone). */
    @Synchronized
    fun belongTo(userId: String) {
        val owner = try { get(OWNER)?.decodeToString() } catch (_: KeysUnreadable) { null }
        if (owner == userId) return
        wipe()
        if (!folder.isDirectory && !folder.mkdirs()) throw IOException("no folder for the keys")
        write(OWNER, userId.encodeToByteArray())
    }

    /** Signed out, the account deleted or the device removed (E2E-15). */
    @Synchronized
    fun wipe() {
        held.clear()
        wiped()
        val files = folder.listFiles() ?: return
        // The owner last: a wipe cut short is still seen to be someone's, and another person's start removes the rest.
        val owner = file(OWNER)
        for (file in files) if (file != owner && !file.delete()) throw IOException("a key was not deleted")
        if (owner.exists() && !owner.delete()) throw IOException("a key was not deleted")
    }

    @Synchronized
    fun identity(): Identity? = json("identity")?.let(::identityOf)

    @Synchronized
    fun saveIdentity(identity: Identity) = put("identity", written(identity).toString().encodeToByteArray())

    @Synchronized
    fun next(): NextKeys? = json("next")?.let {
        val made = it.getJSONObject("package")
        NextKeys(identityOf(it.getJSONObject("identity")),
            MadePackage(HeldPackage(made.bytes("published"), made.bytes("secret")), made.getLong("made")), pinOf(it.getJSONObject("self")))
    }

    @Synchronized
    fun saveNext(next: NextKeys) = put("next", JSONObject().put("identity", written(next.identity)).put("package", written(next.made))
        .put("self", written(next.self)).toString().encodeToByteArray())

    /**
     * The replacement's keys become this phone's. What it has of the chats and of others stays, as every earlier message is still
     * to open (E2E-67). The identity last but one: a stop halfway is taken up again from what is still there.
     */
    @Synchronized
    fun takeNext() {
        val next = next() ?: return
        savePackages(listOf(next.made))
        savePin(next.identity.userId, next.self)
        saveIdentity(next.identity)
        dropNext()
    }

    @Synchronized
    fun dropNext() {
        val file = file("next")
        if (file.exists() && !file.delete()) throw IOException("a key was not deleted")
    }

    /** The published one first, then those it has since replaced. */
    @Synchronized
    fun packages(): List<MadePackage> {
        val all = json("packages")?.getJSONArray("all") ?: return emptyList()
        return (0 until all.length()).map { all.getJSONObject(it) }
            .map { MadePackage(HeldPackage(it.bytes("published"), it.bytes("secret")), it.getLong("made")) }
    }

    @Synchronized
    fun savePackages(packages: List<MadePackage>) =
        put("packages", JSONObject().put("all", JSONArray(packages.map { written(it) })).toString().encodeToByteArray())

    @Synchronized
    override fun state(chat: String): ByteArray? = get("state:$chat")

    @Synchronized
    override fun saveState(chat: String, state: ByteArray) = put("state:$chat", state)

    /** A content key is never replaced: what was opened with it stays openable. */
    @Synchronized
    override fun keep(chat: String, number: Long, key: ByteArray) {
        if (!file("key:$chat:$number").exists()) put("key:$chat:$number", key)
        if (number > (note("highest:$chat")?.toLongOrNull() ?: 0L)) saveNote("highest:$chat", number.toString())
    }

    @Synchronized
    fun contentKey(chat: String, number: Long): ByteArray? = get("key:$chat:$number")

    /** A group this person is no longer in: its keys leave this device (E2E-106). */
    @Synchronized
    fun forget(chat: String) {
        val highest = note("highest:$chat")?.toLongOrNull() ?: 0L
        val names = (1..highest).flatMap { listOf("key:$chat:$it", "note:saved:$chat:$it") } + listOf("state:$chat", "note:highest:$chat", "note:lines:$chat")
        for (file in names.map(::file)) if (file.exists() && !file.delete()) throw IOException("a key was not deleted")
    }

    /** Small things beside the keys (a key backed up, a revision seen), sealed as they are. */
    @Synchronized
    fun note(name: String): String? = get("note:$name")?.decodeToString()

    @Synchronized
    fun saveNote(name: String, value: String) = put("note:$name", value.encodeToByteArray())

    @Synchronized
    override fun pin(userId: String): Pin? = json("pin:$userId")?.let(::pinOf)

    @Synchronized
    override fun savePin(userId: String, pin: Pin) = put("pin:$userId", written(pin).toString().encodeToByteArray())

    @Synchronized
    override fun peer(chat: String): String? = get("peer:$chat")?.decodeToString()

    @Synchronized
    override fun savePeer(chat: String, userId: String) = put("peer:$chat", userId.encodeToByteArray())

    /** A file's name says nothing of what it holds, and no id from the server becomes part of a path. */
    private fun file(name: String) = File(folder, sha256(name.encodeToByteArray()).joinToString("") { "%02x".format(it) })

    private fun put(name: String, value: ByteArray) {
        // Keys wiped while a request was on its way are not written again.
        if (!file(OWNER).exists()) throw IOException("the keys are no one's")
        write(name, value)
    }

    /** Written beside and moved over, so that a stop halfway leaves the one before. */
    private fun write(name: String, value: ByteArray) {
        val next = File(folder, "next")
        next.writeBytes(seal.seal(framed(name, value)))
        if (!next.renameTo(file(name))) throw IOException("a key was not saved")
    }

    /** Null when there is none. The name is sealed with the value, so one file cannot stand in for another. */
    private fun get(name: String): ByteArray? {
        val file = file(name)
        if (!file.exists()) {
            held.remove(name)
            return null
        }
        val sealed = file.readBytes()
        val last = held[name]
        val clear = if (last != null && last.first.contentEquals(sealed)) last.second
        else (seal.open(sealed) ?: throw KeysUnreadable()).also { held[name] = sealed to it }
        val head = framed(name)
        val start = head.size + Int.SIZE_BYTES
        if (clear.size < start || !clear.copyOf(head.size).contentEquals(head) ||
            ByteBuffer.wrap(clear, head.size, Int.SIZE_BYTES).int != clear.size - start) throw KeysUnreadable()
        return clear.copyOfRange(start, clear.size)
    }

    private fun json(name: String): JSONObject? = get(name)?.let {
        try {
            JSONObject(it.decodeToString())
        } catch (_: JSONException) {
            // The exception would carry what was read.
            throw KeysUnreadable()
        }
    }

    private fun identityOf(it: JSONObject) = Identity(it.getString("user"), it.getString("device"), it.bytes("secret"),
        it.bytes("public"), it.bytes("certificate"), it.bytes("account"), it.bytes("backup"))

    private fun written(identity: Identity) = JSONObject().put("user", identity.userId).put("device", identity.deviceId)
        .put("secret", encode(identity.deviceSecret)).put("public", encode(identity.devicePublic))
        .put("certificate", encode(identity.certificate)).put("account", encode(identity.accountSecret))
        .put("backup", encode(identity.backupKey))

    private fun written(made: MadePackage) =
        JSONObject().put("published", encode(made.held.published)).put("secret", encode(made.held.secret)).put("made", made.made)

    private fun pinOf(pin: JSONObject): Pin {
        val earlier = pin.getJSONArray("earlier")
        return Pin(pin.getString("key"), pin.getBoolean("verified"), (0 until earlier.length()).map(earlier::getString),
            pin.opt("waiting") as? String, pin.getInt("mark"), pin.opt("chat") as? String)
    }

    private fun written(pin: Pin) = JSONObject().put("key", pin.key).put("verified", pin.verified).put("earlier", JSONArray(pin.earlier))
        .put("waiting", pin.waiting).put("mark", pin.mark).put("chat", pin.chat)

    private fun JSONObject.bytes(name: String): ByteArray = Base64.getDecoder().decode(getString(name))

    private fun encode(bytes: ByteArray) = Base64.getEncoder().encodeToString(bytes)

    private companion object {
        const val OWNER = "owner"
    }
}
