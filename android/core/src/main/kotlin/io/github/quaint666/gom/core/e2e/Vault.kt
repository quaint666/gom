package io.github.quaint666.gom.core.e2e

import java.nio.ByteBuffer
import java.security.MessageDigest
import java.util.Base64
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

// What a person keeps on the server for their other devices, the same bytes as the web's `rows.ts`, `pins.ts` and `safety.ts`:
// content keys and pins sealed under the backup key, and the number two people compare.

private const val SAFETY_GROUPS = 12
private const val SAFETY_BYTES = 5

private fun rowBound(userId: String, chat: String, number: Long) = framed("gom/content-key/v1", userId, chat, number.toString())

private fun pinBound(userId: String, person: String) = framed("gom/pin/v1", userId, person)

fun sealRow(backupKey: ByteArray, userId: String, chat: String, number: Long, key: ByteArray, random: Random = secureRandom): ByteArray =
    sealWithNonce(backupKey, rowBound(userId, chat, number), key, random)

/** Null when it was not sealed under this key for this person, chat and number. */
fun openRow(backupKey: ByteArray, userId: String, chat: String, number: Long, sealed: ByteArray): ByteArray? =
    openWithNonce(backupKey, rowBound(userId, chat, number), sealed)

/** What is shared of a pin: a waiting key is each device's to find again. */
fun sharedPin(pin: Pin): String = JSONObject().put("key", pin.key).put("verified", pin.verified).put("earlier", JSONArray(pin.earlier))
    .put("mark", pin.mark).put("chat", pin.chat).toString()

fun sealPin(backupKey: ByteArray, userId: String, person: String, pin: Pin, random: Random = secureRandom): ByteArray =
    sealWithNonce(backupKey, pinBound(userId, person), sharedPin(pin).encodeToByteArray(), random)

/** Null when it does not open for this person, or is not a pin. */
fun openPin(backupKey: ByteArray, userId: String, person: String, sealed: ByteArray): Pin? {
    val plain = openWithNonce(backupKey, pinBound(userId, person), sealed) ?: return null
    return try {
        val json = JSONObject(plain.decodeToString())
        val earlier = json.getJSONArray("earlier")
        Pin(json.getString("key"), json.getBoolean("verified"), (0 until earlier.length()).map(earlier::getString),
            mark = json.optInt("mark"), chat = json.opt("chat") as? String)
    } catch (_: JSONException) {
        null
    }
}

/**
 * The server can hold back or return an older row, so rows are merged and never just taken: each mark, unmark and approval counts
 * up, and the higher count wins (E2E-60).
 */
fun merge(local: Pin?, remote: Pin): Pin {
    if (local == null) return remote
    val newer = if (remote.mark > local.mark || (remote.mark == local.mark && local.key in remote.earlier)) remote else local
    val earlier = (local.earlier + remote.earlier + local.key + remote.key).distinct().filter { it != newer.key }
    return newer.copy(earlier = earlier, chat = local.chat ?: remote.chat)
}

/** A person's id and account key, as the server writes them. */
class Side(val id: String, val key: String)

/** Sixty digits, in twelve groups of five, the same on both sides (E2E-57). */
fun safetyNumber(a: Side, b: Side): String {
    val (first, second) = if (a.id < b.id) a to b else b to a
    val hash = MessageDigest.getInstance("SHA-512").digest(framed("gom/safety/v1", first.id, first.key, second.id, second.key))
    return (0 until SAFETY_GROUPS).joinToString(" ") { group ->
        val part = ByteBuffer.allocate(Long.SIZE_BYTES).apply { position(Long.SIZE_BYTES - SAFETY_BYTES) }
            .put(hash, group * SAFETY_BYTES, SAFETY_BYTES)
        (part.getLong(0) % 100_000).toString().padStart(SAFETY_BYTES, '0')
    }
}

internal fun base64(bytes: ByteArray): String = Base64.getEncoder().encodeToString(bytes)

/** Null when it is not base64. */
internal fun unbase64(text: String): ByteArray? = try {
    Base64.getDecoder().decode(text)
} catch (_: IllegalArgumentException) {
    null
}
