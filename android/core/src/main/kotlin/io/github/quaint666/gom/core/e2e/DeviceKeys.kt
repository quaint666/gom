package io.github.quaint666.gom.core.e2e

import io.github.quaint666.gom.core.Answer
import java.util.Base64
import java.util.UUID
import org.json.JSONObject

/** A week, then a new key package replaces the published one; one lasts 83 days (the MLS library's `lifetime`, as the web's). */
private const val RENEW = 7L * 24 * 60 * 60 * 1000
private const val USABLE = 83L * 24 * 60 * 60 * 1000
private const val KEY_BYTES = 32

/** What making a device's keys needs of the MLS library. */
interface DeviceCrypto {
    fun publicKey(secret: ByteArray): ByteArray
    fun certify(accountSecret: ByteArray, userId: String, deviceId: String, devicePublic: ByteArray): ByteArray
    fun newPackage(identity: Identity): HeldPackage
    /** False also for one that has run out. */
    fun fitsGroups(published: ByteArray): Boolean
}

/** The key packages welcomes may be for, the newest first, and whether the server has the newest. */
class Packages(val held: List<HeldPackage>, val published: Boolean)

/**
 * This device's own keys (docs/encryption.md §3; the web's `flow.ts` and `session.ts`): taking the person's keys, telling the
 * server of the device, and keeping a key package published (E2E-71). [send] is a request on Gom. Blocks: never on the main
 * thread.
 */
class DeviceKeys(private val keys: PhoneKeys, private val crypto: DeviceCrypto,
    private val send: (method: String, path: String, json: String?) -> Answer, private val now: () -> Long = System::currentTimeMillis,
    private val random: Random = secureRandom) {

    /** This person's, or null when this phone holds none it can read. */
    fun identity(userId: String): Identity? = try {
        keys.identity()?.takeIf { it.userId == userId }
    } catch (_: KeysUnreadable) {
        null
    }

    /** The keys of this person's replacement that was sent and not yet known to be taken. */
    fun next(userId: String): Identity? = try {
        keys.next()?.identity?.takeIf { it.userId == userId }
    } catch (_: KeysUnreadable) {
        null
    }

    fun saveNext(next: NextKeys) = keys.saveNext(next)

    /** The server holds the keys of the replacement: they are this phone's from here on. */
    fun takeNext() = keys.takeNext()

    fun dropNext() = keys.dropNext()

    /**
     * This device takes the person's keys, however it got them: its own device key, certified, kept and joined. They are kept
     * before they are sent: after a lost answer the same device joins again.
     */
    fun adopt(userId: String, accountSecret: ByteArray, backupKey: ByteArray): Answer {
        keys.belongTo(userId)
        val kept = identity(userId)?.takeIf { it.accountSecret.contentEquals(accountSecret) }
        if (kept == null) {
            // Another account key's chats, or ones that cannot be read, are not carried into these.
            keys.wipe()
            keys.belongTo(userId)
        }
        val identity = kept ?: make(userId, accountSecret, backupKey)
        keys.saveIdentity(identity)
        return join(identity)
    }

    /** A device of this phone's for new keys, not yet kept: the setup sends it with them. */
    fun newDevice(userId: String, accountSecret: ByteArray, backupKey: ByteArray): Identity = make(userId, accountSecret, backupKey)

    /** Keeps the device the server has just taken with new keys. What was kept of other keys goes. */
    fun keep(identity: Identity) {
        keys.belongTo(identity.userId)
        keys.wipe()
        keys.belongTo(identity.userId)
        keys.saveIdentity(identity)
    }

    /** Tells the server of this device; also when its sign-in is new. A removed device wipes its keys (E2E-15). */
    fun join(identity: Identity): Answer {
        val body = JSONObject().put("accountKey", encode(crypto.publicKey(identity.accountSecret)))
            .put("publicKey", encode(identity.devicePublic)).put("certificate", encode(identity.certificate))
        val answer = send("PUT", "/api/keys/devices/${identity.deviceId}", body.toString())
        if (answer.error == "device_removed") keys.wipe()
        return answer
    }

    /**
     * Publishes this device's key package, so that others can add it while it is away: a new one after a week, keeping the replaced
     * private halves while a welcome may still be for one. It is sent each time, since the server may have dropped it.
     */
    fun publishPackage(identity: Identity): Packages {
        var all = keys.packages()
        val newest = all.firstOrNull()
        if (newest == null || now() - newest.made > RENEW || !crypto.fitsGroups(newest.held.published)) {
            all = listOf(MadePackage(crypto.newPackage(identity), now())) + all.filter { now() - it.made < USABLE }
            // Kept before anyone can use it.
            keys.savePackages(all)
        }
        val sent = HttpKeyServer(send).publish(all.first().held.published)
        return Packages(all.map { it.held }, sent)
    }

    private fun make(userId: String, accountSecret: ByteArray, backupKey: ByteArray): Identity {
        val deviceId = UUID.randomUUID().toString()
        val secret = random(KEY_BYTES)
        val public = crypto.publicKey(secret)
        return Identity(userId, deviceId, secret, public, crypto.certify(accountSecret, userId, deviceId, public), accountSecret, backupKey)
    }

    private fun encode(bytes: ByteArray) = Base64.getEncoder().encodeToString(bytes)
}
