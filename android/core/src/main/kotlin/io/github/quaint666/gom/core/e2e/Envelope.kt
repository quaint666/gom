package io.github.quaint666.gom.core.e2e

/**
 * One encrypted message (docs/encryption.md §3), the same bytes as the web's `envelope.ts`: its words sealed with a key made for
 * it alone from the chat's content key, and signed, with everything that travels beside it, by the sending device.
 */

/** What travels readably beside the sealed words; all of it is signed. `replyTo` is "" for a message that answers none. */
data class Header(val chat: String, val sender: String, val clientId: String, val replyTo: String, val keyNumber: Long, val revision: Int)

sealed interface Content {
    /** `box`: the sealed list of the message's files (FileList.kt). */
    data class Words(val text: String, val box: String? = null) : Content

    data class Sticker(val sticker: String) : Content
}

class Envelope(val ciphertext: ByteArray, val signature: ByteArray)

/** The server's own longest message, in UTF-16 units; and the longest sticker code. */
private const val MAX_TEXT = 16_000
private const val MAX_STICKER = 64

internal fun bound(h: Header): ByteArray = framed(h.chat, h.sender, h.clientId, h.replyTo, h.keyNumber.toString(), h.revision.toString())

private fun signed(h: Header, ciphertext: ByteArray): ByteArray = framed("gom/signature/v1", "message", bound(h), ciphertext)

/** Opens this one message and no other: what a report hands over. */
fun messageKey(contentKey: ByteArray, sender: String, clientId: String): ByteArray =
    hkdf(contentKey, framed("gom/message/v1", sender, clientId))

fun sealMessage(contentKey: ByteArray, header: Header, content: Content, sign: Sign, random: Random = secureRandom): Envelope {
    val values = linkedMapOf<String, Any?>("v" to 1)
    when (content) {
        is Content.Words -> {
            values["text"] = content.text
            content.box?.let { values["box"] = it }
        }
        is Content.Sticker -> values["sticker"] = content.sticker
    }
    val key = messageKey(contentKey, header.sender, header.clientId)
    val ciphertext = sealWithNonce(key, bound(header), StrictJson.write(values).encodeToByteArray(), random)
    return Envelope(ciphertext, sign(signed(header, ciphertext)))
}

/** A decrypted message is another person's input: only what Gom knows is read from it, and anything else is dropped (E2E-49). */
private fun read(plain: ByteArray): Content? {
    val value = try {
        StrictJson.parse(plain.decodeToString().removePrefix("\uFEFF")) as? Map<*, *>
    } catch (_: StrictJson.NotJson) {
        null
    }
    if (value == null || value["v"] != 1.0) return null
    val text = value["text"]
    if (text is String) {
        return if (text.length > MAX_TEXT || value.containsKey("sticker")) null else Content.Words(text, value["box"] as? String)
    }
    val sticker = value["sticker"]
    return if (sticker is String && sticker.length <= MAX_STICKER) Content.Sticker(sticker) else null
}

/** With the key of this one message. Null when it does not open. */
fun openWithMessageKey(key: ByteArray, header: Header, ciphertext: ByteArray): Content? =
    openWithNonce(key, bound(header), ciphertext)?.let(::read)

/** Null when the signature is not that device's over exactly this message, or it does not open. */
fun openMessage(contentKey: ByteArray, header: Header, envelope: Envelope, devicePublic: ByteArray, verify: Verify): Content? {
    if (!verify(devicePublic, signed(header, envelope.ciphertext), envelope.signature)) return null
    return openWithMessageKey(messageKey(contentKey, header.sender, header.clientId), header, envelope.ciphertext)
}
