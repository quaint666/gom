package io.github.quaint666.gom.core.e2e

/**
 * A reaction in an encrypted chat (docs/encryption.md §7): the emoji padded with zero bytes to one length, so the server cannot
 * tell which, sealed for its message and person and signed by the sending device.
 */

/** What a reaction is bound to: whose it is, on which message of which chat, under which key. */
data class ReactionHeader(val chat: String, val messageId: String, val reactor: String, val keyNumber: Long)

class SealedReaction(val sealed: ByteArray, val signature: ByteArray)

private const val PADDED = 16

private fun bound(h: ReactionHeader) = framed(h.chat, h.messageId, h.reactor, h.keyNumber.toString())

private fun signed(h: ReactionHeader, sealed: ByteArray) = framed("gom/signature/v1", "reaction", bound(h), sealed)

internal fun reactionKey(contentKey: ByteArray, reactor: String, messageId: String): ByteArray =
    hkdf(contentKey, framed("gom/reaction-key/v1", reactor, messageId))

fun sealReaction(contentKey: ByteArray, header: ReactionHeader, emoji: String, sign: Sign, random: Random = secureRandom): SealedReaction {
    val bytes = emoji.encodeToByteArray()
    require(bytes.size in 1..PADDED) { "not a reaction" }
    val sealed = sealWithNonce(reactionKey(contentKey, header.reactor, header.messageId), bound(header), bytes.copyOf(PADDED), random)
    return SealedReaction(sealed, sign(signed(header, sealed)))
}

/** Null when it is not what that device signed, does not open, or is none of `allowed`: the server's reactions (E2E-78). */
fun openReaction(
    contentKey: ByteArray,
    header: ReactionHeader,
    reaction: SealedReaction,
    devicePublic: ByteArray,
    verify: Verify,
    allowed: List<String>,
): String? {
    if (!verify(devicePublic, signed(header, reaction.sealed), reaction.signature)) return null
    val plain = openWithNonce(reactionKey(contentKey, header.reactor, header.messageId), bound(header), reaction.sealed)
    if (plain == null || plain.size != PADDED) return null
    val emoji = plain.copyOf(plain.indexOfLast { it != 0.toByte() } + 1).decodeToString()
    return emoji.takeIf { it in allowed }
}
