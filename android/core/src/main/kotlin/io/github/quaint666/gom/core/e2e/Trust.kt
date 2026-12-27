package io.github.quaint666.gom.core.e2e

import java.util.Base64

// Whose a device is (docs/encryption.md §4), the same rules as the web's `trust.ts`. The server says who has which keys, and it is
// not believed by itself: the first account key seen for a person is pinned, a device counts only with that person's certificate,
// and a changed key is taken with a notice, unless the person was marked verified, when it waits for approval. A key that had
// already been replaced waits for approval for anybody (E2E-69). Keys are base64, as the server writes them.

/** A device as the server describes it; [keyPackage] is what others add it with while it is away. */
class PublicDevice(val id: String, val publicKey: ByteArray, val certificate: ByteArray, val live: Boolean, val keyPackage: ByteArray?,
    /** Whether a group's keys should hold it (E2E-87). */
    val wanted: Boolean = true)

/**
 * A member of a chat as the server describes them; [accountKey] is null while they have set up none. [encryptionKey] is what
 * earlier keys are sealed to, with the account key's signature over it (E2E-54); [lacks]: the chat's key numbers neither their
 * backup nor a handover has for them, as ranges.
 */
class ChatPerson(val id: String, val accountKey: String?, val retiredKeys: List<String>, val devices: List<PublicDevice>,
    val encryptionKey: String? = null, val encryptionCertificate: String? = null, val lacks: List<LongRange> = emptyList())

/**
 * What this device remembers of a person's account keys. [waiting]: a changed key not yet approved. [mark] counts the person's own
 * marks and approvals; [chat] is the one-to-one chat they were first seen as the other one of.
 */
data class Pin(val key: String, val verified: Boolean = false, val earlier: List<String> = emptyList(), val waiting: String? = null,
    val mark: Int = 0, val chat: String? = null)

/** [CHANGED]: taken, and the chat says so. [BLOCKED]: not taken; nothing is sent until it is approved. */
enum class Change { SAME, FIRST, CHANGED, BLOCKED }

fun look(pin: Pin?, accountKey: String?): Pair<Pin?, Change> = when {
    accountKey == null -> pin to Change.SAME
    pin == null -> Pin(accountKey) to Change.FIRST
    accountKey == pin.key -> pin.copy(waiting = null) to Change.SAME
    pin.verified || accountKey in pin.earlier -> pin.copy(waiting = accountKey) to Change.BLOCKED
    else -> pin.copy(key = accountKey, verified = false, earlier = pin.earlier + pin.key, waiting = null) to Change.CHANGED
}

/** The waiting key is taken, and the person is no longer marked verified. */
fun approve(pin: Pin): Pin {
    val waiting = pin.waiting ?: return pin
    return pin.copy(key = waiting, verified = false, earlier = (pin.earlier + pin.key).filter { it != waiting }, waiting = null,
        mark = pin.mark + 1)
}

/** What a device's credential says of it. */
class Leaf(val userId: String, val deviceId: String, val publicKey: ByteArray, val certificate: ByteArray)

/** Certified under one of these account keys. */
fun vouchedBy(leaf: Leaf, accountKeys: List<String>, verify: Verify): Boolean {
    val vouched = "gom/device/v1\n${leaf.userId}\n${leaf.deviceId}\n${Base64.getEncoder().encodeToString(leaf.publicKey)}".encodeToByteArray()
    return accountKeys.any { key ->
        val bytes = try { Base64.getDecoder().decode(key) } catch (_: IllegalArgumentException) { null }
        bytes != null && verify(bytes, vouched, leaf.certificate)
    }
}

/**
 * Whether new messages may be sealed to this device (E2E-46): certified under its person's key as pinned now, and not removed or
 * retired. The server saying a device is gone can only take it out, never let one in.
 */
fun current(leaf: Leaf, person: ChatPerson?, pin: Pin?, verify: Verify): Boolean {
    if (person == null || pin == null || pin.waiting != null) return false
    return vouchedBy(leaf, listOf(pin.key), verify) && person.devices.any { it.id == leaf.deviceId && it.live }
}
