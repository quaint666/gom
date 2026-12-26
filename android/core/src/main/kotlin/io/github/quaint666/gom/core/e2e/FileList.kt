package io.github.quaint666.gom.core.e2e

import java.util.Base64

/**
 * The list of a message's files, sealed inside the signed message (docs/encryption.md §7), the same bytes as the web's `box.ts`.
 * It is sealed under a second key made from the chat's content key, so a report, which carries the message's key, opens the
 * words and no file. What opens is another person's input and goes through a strict reader.
 */

/** What it takes to open one sealed blob: its key and SHA-256 (base64), and its length before it was sealed. */
data class SealedPart(val k: String, val sha: String, val n: Int)

enum class FileKind(val word: String) { Image("image"), Video("video"), File("file") }

/** One file of a message, as its sender's device describes it. `id`: the upload on the server. `t`: its small version. */
data class FileRef(
    val id: String,
    val part: SealedPart,
    val kind: FileKind,
    val name: String,
    val w: Int? = null,
    val h: Int? = null,
    val ms: Int? = null,
    val anim: Boolean = false,
    val t: SealedPart? = null,
)

/**
 * The format's own ceiling: the most files one list holds, the most bytes of one file or small version, and the most pixels,
 * frames and pixels over all frames of a picture a device shows. It is not the server's sending limits, which may be lowered
 * later without making a file already sent unopenable. The web holds the same (tests/vectors/encrypted-files.json).
 */
object Ceiling {
    const val FILES = 100
    const val BYTES = 256 * 1024 * 1024
    const val PIXELS = 60_000_000
    const val FRAMES = 1000
    const val FRAME_PIXELS = 150_000_000
}

private val ID = Regex("[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")

/** 32 bytes in base64. */
private val BYTES32 = Regex("[A-Za-z0-9+/]{43}=")

internal fun filesKey(contentKey: ByteArray, sender: String, clientId: String): ByteArray =
    hkdf(contentKey, framed("gom/files-key/v1", sender, clientId))

private fun partValues(part: SealedPart): LinkedHashMap<String, Any?> = linkedMapOf("k" to part.k, "sha" to part.sha, "n" to part.n)

internal fun fileValues(file: FileRef): Map<String, Any?> {
    val values = linkedMapOf<String, Any?>("id" to file.id)
    values.putAll(partValues(file.part))
    values["kind"] = file.kind.word
    values["name"] = file.name
    file.w?.let { values["w"] = it }
    file.h?.let { values["h"] = it }
    file.ms?.let { values["ms"] = it }
    if (file.anim) values["anim"] = true
    file.t?.let { values["t"] = partValues(it) }
    return values
}

internal fun sealList(contentKey: ByteArray, header: Header, json: String, random: Random): String {
    val key = filesKey(contentKey, header.sender, header.clientId)
    return Base64.getEncoder().encodeToString(sealWithNonce(key, bound(header), json.encodeToByteArray(), random))
}

fun sealFiles(contentKey: ByteArray, header: Header, files: List<FileRef>, random: Random = secureRandom): String =
    sealList(contentKey, header, StrictJson.write(files.map(::fileValues)), random)

/** A whole number from 1 to `most`. */
private fun count(value: Any?, most: Int): Int? =
    (value as? Double)?.takeIf { it == Math.rint(it) && it >= 1 && it <= most }?.toInt()

private fun part(value: Map<*, *>): SealedPart? {
    val k = value["k"] as? String ?: return null
    val sha = value["sha"] as? String ?: return null
    val n = count(value["n"], Ceiling.BYTES) ?: return null
    return if (BYTES32.matches(k) && BYTES32.matches(sha)) SealedPart(k, sha, n) else null
}

/**
 * Only what Gom knows is kept (E2E-49, E2E-99). A file with a required value that is missing or wrong is dropped, as is one past
 * the format's ceiling or with an id already taken; an optional value that is wrong is left out. Null: not a list at all.
 */
private fun read(value: Any?): List<FileRef>? {
    if (value !is List<*>) return null
    val files = LinkedHashMap<String, FileRef>()
    for (given in value) {
        if (files.size == Ceiling.FILES) break
        if (given !is Map<*, *>) continue
        val kind = FileKind.entries.find { it.word == given["kind"] } ?: continue
        val blob = part(given) ?: continue
        val id = given["id"] as? String ?: continue
        val name = given["name"] as? String ?: continue
        if (!ID.matches(id) || id in files) continue
        files[id] = FileRef(
            id, blob, kind, cleanName(name),
            w = count(given["w"], Int.MAX_VALUE),
            h = count(given["h"], Int.MAX_VALUE),
            ms = count(given["ms"], Int.MAX_VALUE),
            anim = given["anim"] == true,
            t = (given["t"] as? Map<*, *>)?.let(::part),
        )
    }
    return files.values.toList()
}

/** One file as the phone keeps it until its message is sent: the list's own JSON, read back by the list's own strict reader. */
internal fun fileText(file: FileRef): String = StrictJson.write(fileValues(file))

internal fun fileOf(text: String): FileRef? = try {
    read(StrictJson.parse("[$text]"))?.firstOrNull()
} catch (_: StrictJson.NotJson) {
    null
}

/** Null when it does not open for this message, or is not a list: the words are still shown, and no file of it can be opened. */
fun openFiles(contentKey: ByteArray, header: Header, box: String): List<FileRef>? {
    val whole = try {
        Base64.getDecoder().decode(box)
    } catch (_: IllegalArgumentException) {
        return null
    }
    val plain = openWithNonce(filesKey(contentKey, header.sender, header.clientId), bound(header), whole) ?: return null
    return try {
        read(StrictJson.parse(plain.decodeToString().removePrefix("\uFEFF")))
    } catch (_: StrictJson.NotJson) {
        null
    }
}
