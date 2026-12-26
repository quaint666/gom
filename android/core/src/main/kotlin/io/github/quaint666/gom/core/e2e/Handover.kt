package io.github.quaint666.gom.core.e2e

/**
 * Passing a chat's earlier keys to a friend who set up later (docs/encryption.md §7), the same bytes as the web's `handover.ts`:
 * the friend's account publishes an encryption key, the other member's device seals each content key to it (HPKE) and signs what
 * it sealed, and the friend's device checks both.
 */

/** HPKE (X25519), by the MLS library's Rust. A key pair is made from its seed. */
interface Hpke {
    fun publicKey(seed: ByteArray): ByteArray
    fun seal(recipient: ByteArray, info: ByteArray, plain: ByteArray): ByteArray
    /** Null when it was not sealed to this seed's key under [info]. */
    fun open(seed: ByteArray, info: ByteArray, sealed: ByteArray): ByteArray?
}

/** The account's: from the account secret, so every device of the person has the same key pair. */
fun encryptionSeed(accountSecret: ByteArray): ByteArray = hkdf(accountSecret, framed("gom/encryption-seed/v1"))

/** What the account key signs to say that an encryption key is this person's; [publicKey] in base64. */
fun encryptionKeyClaim(userId: String, publicKey: String): ByteArray = framed("gom/encryption-key/v1", userId, publicKey)

/**
 * The key to hand this person earlier keys under, or null when they are to get none: only one certified under their pinned account
 * key, and only while that is the first they have had (E2E-56), here or by the server's account.
 */
fun givable(person: ChatPerson, pin: Pin?, verify: Verify): ByteArray? {
    if (pin == null || pin.waiting != null || pin.earlier.isNotEmpty() || person.retiredKeys.isNotEmpty()) return null
    val key = person.encryptionKey ?: return null
    val certificate = person.encryptionCertificate?.let(::unbase64) ?: return null
    val account = unbase64(pin.key) ?: return null
    return if (verify(account, encryptionKeyClaim(person.id, key), certificate)) unbase64(key) else null
}

/** Which key is handed to whom: the chat, the receiving person and the key's number. */
data class HandedRow(val chat: String, val to: String, val number: Long)

private fun bound(row: HandedRow) = framed("gom/handover/v1", row.chat, row.to, row.number.toString())

internal fun handedSignature(row: HandedRow, sealed: ByteArray): ByteArray =
    framed("gom/handover/v1", row.chat, row.to, row.number.toString(), base64(sealed))

class HandedKey(val sealed: ByteArray, val signature: ByteArray)

fun sealKey(hpke: Hpke, recipient: ByteArray, row: HandedRow, key: ByteArray, sign: Sign): HandedKey {
    val sealed = hpke.seal(recipient, bound(row), key)
    return HandedKey(sealed, sign(handedSignature(row, sealed)))
}

/** Null when it is not what that device signed, or was not sealed to this account for this chat and number. */
fun openKey(hpke: Hpke, accountSecret: ByteArray, row: HandedRow, handed: HandedKey, device: ByteArray, verify: Verify): ByteArray? {
    if (!verify(device, handedSignature(row, handed.sealed), handed.signature)) return null
    return hpke.open(encryptionSeed(accountSecret), bound(row), handed.sealed)
}
