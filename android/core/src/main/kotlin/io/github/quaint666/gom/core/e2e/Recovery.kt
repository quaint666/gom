package io.github.quaint666.gom.core.e2e

import io.github.quaint666.gom.shared.Lists
import java.util.Base64
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

// The recovery key and the backup it opens (docs/encryption.md §3, §6): the web's `keys/recovery.ts` and `keys/crypto.ts`.

private const val BYTES = 40
private const val CHARACTERS = BYTES * 8 / 5
private const val KEY_BYTES = 32
private val INFO = "gom/recovery/v1".encodeToByteArray()

/** A new key, written as 64 characters in 16 groups of 4. */
fun newRecoveryKey(random: Random = secureRandom): String {
    val text = StringBuilder()
    var held = 0
    var bits = 0
    for (byte in random(BYTES)) {
        held = (held shl 8) or (byte.toInt() and 0xff)
        bits += 8
        while (bits >= 5) {
            bits -= 5
            text.append(Lists.RECOVERY_ALPHABET[(held shr bits) and 31])
        }
        held = held and ((1 shl bits) - 1)
    }
    return text.chunked(4).joinToString("-")
}

/** The bytes of a key as typed (any case, with or without the dashes and spaces), or null when it is not one. */
fun parseRecoveryKey(typed: String): ByteArray? {
    val text = typed.filterNot { it == '-' || it.isWhitespace() }.uppercase()
        .replace('O', '0').replace('I', '1').replace('L', '1')
    if (text.length != CHARACTERS) return null
    val bytes = ByteArray(BYTES)
    var held = 0
    var bits = 0
    var at = 0
    for (character in text) {
        val value = Lists.RECOVERY_ALPHABET.indexOf(character)
        if (value < 0) return null
        held = (held shl 5) or value
        bits += 5
        if (bits >= 8) {
            bits -= 8
            bytes[at++] = (held shr bits).toByte()
            held = held and ((1 shl bits) - 1)
        }
    }
    return bytes
}

class Backup(val wrappedKey: ByteArray, val data: ByteArray)

class OpenedKeys(val accountSecret: ByteArray, val backupKey: ByteArray)

/** The backup key sealed under the recovery key, and the account key sealed under the backup key; both bound to the person. */
fun sealBackup(recovery: ByteArray, userId: String, backupKey: ByteArray, accountSecret: ByteArray, random: Random = secureRandom): Backup {
    val clear = JSONObject().put("v", 1).put("accountKey", Base64.getEncoder().encodeToString(accountSecret))
        .put("contentKeys", JSONArray()).toString()
    return Backup(sealWrappedKey(recovery, userId, backupKey, random),
        sealWithNonce(backupKey, userId.encodeToByteArray(), clear.encodeToByteArray(), random))
}

fun sealWrappedKey(recovery: ByteArray, userId: String, backupKey: ByteArray, random: Random = secureRandom): ByteArray =
    sealWithNonce(hkdf(recovery, INFO), userId.encodeToByteArray(), backupKey, random)

/** Null when the recovery key is not the one, the backup is another person's, or it has been altered. */
fun openBackup(recovery: ByteArray, userId: String, backup: Backup): OpenedKeys? {
    val backupKey = openWithNonce(hkdf(recovery, INFO), userId.encodeToByteArray(), backup.wrappedKey) ?: return null
    if (backupKey.size != KEY_BYTES) return null
    val clear = openWithNonce(backupKey, userId.encodeToByteArray(), backup.data) ?: return null
    return try {
        val data = JSONObject(clear.decodeToString())
        val secret = Base64.getDecoder().decode(data.getString("accountKey"))
        if (data.getInt("v") != 1 || secret.size != KEY_BYTES) null else OpenedKeys(secret, backupKey)
    } catch (_: JSONException) {
        null
    } catch (_: IllegalArgumentException) {
        null
    }
}

/** Whether this backup key is the one these data were sealed with. */
fun fits(backupKey: ByteArray, userId: String, data: ByteArray): Boolean =
    openWithNonce(backupKey, userId.encodeToByteArray(), data) != null
