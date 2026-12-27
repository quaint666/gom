package io.github.quaint666.gom.core.e2e

import org.json.JSONObject

/**
 * What it takes to open one message of an encrypted chat with what a device already holds, the same rules as the web's
 * `opening.ts`: whose device signed it and whether it is believed (E2E-48, E2E-63), then the signature and the words.
 */

/** An encrypted message as the server holds it; the bytes in base64. [revision]: how many times it was edited. */
data class Envelope64(val keyNumber: Long, val device: String, val ciphertext: String, val signature: String, val replyTo: String?,
    val revision: Int) {

    fun json(): JSONObject = JSONObject().put("keyNumber", keyNumber).put("device", device).put("ciphertext", ciphertext)
        .put("signature", signature).put("replyTo", replyTo).put("revision", revision)

    companion object {
        /** Null for what is not one: the message cannot be opened. */
        fun of(json: JSONObject): Envelope64? {
            val number = (json.opt("keyNumber") as? Number)?.toLong() ?: return null
            val device = json.opt("device") as? String ?: return null
            val ciphertext = json.opt("ciphertext") as? String ?: return null
            val signature = json.opt("signature") as? String ?: return null
            return Envelope64(number, device, ciphertext, signature, json.opt("replyTo") as? String,
                (json.opt("revision") as? Number)?.toInt() ?: 0)
        }
    }
}

/**
 * A message opened; [unchecked]: its sender is vouched for by the server alone (E2E-63). [files]: its list of files, null where
 * there is none or it does not open (E2E-98).
 */
data class Opened(val content: Content, val unchecked: Boolean, val files: List<FileRef>? = null)

class Signer(val key: ByteArray, val unchecked: Boolean)

/**
 * The sending device's key, when it is that person's: certified under an account key pinned here, now or earlier ([own]: the
 * person's own, for their other devices). Under one only the server says they had, unchecked. Null: not theirs.
 */
fun signerOf(person: ChatPerson, device: String, pin: Pin?, own: String?, verify: Verify): Signer? {
    val found = person.devices.firstOrNull { it.id == device } ?: return null
    val seen = listOfNotNull(pin?.key, own) + pin?.earlier.orEmpty()
    val leaf = Leaf(person.id, device, found.publicKey, found.certificate)
    return when {
        vouchedBy(leaf, seen, verify) -> Signer(found.publicKey, false)
        vouchedBy(leaf, person.retiredKeys, verify) -> Signer(found.publicKey, true)
        else -> null
    }
}

/** Null when it is not what that device signed, or does not open. */
fun openSealed(contentKey: ByteArray, signer: Signer, chat: String, sender: String, clientId: String, sealed: Envelope64,
    verify: Verify): Opened? {
    val header = Header(chat, sender, clientId, sealed.replyTo.orEmpty(), sealed.keyNumber, sealed.revision)
    val envelope = Envelope(unbase64(sealed.ciphertext) ?: return null, unbase64(sealed.signature) ?: return null)
    val content = openMessage(contentKey, header, envelope, signer.key, verify) ?: return null
    val files = (content as? Content.Words)?.box?.let { openFiles(contentKey, header, it) }
    return Opened(content, signer.unchecked, files)
}
