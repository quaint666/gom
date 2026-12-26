package io.github.quaint666.gom.core.e2e

/**
 * One sealed file (docs/encryption.md §7), the same bytes as the web's `blob.ts`: the file in chunks, each sealed under a key of
 * this blob's own, with no header. A chunk's nonce is its place and whether it is the last, so chunks cannot be left out, added
 * or moved. Held whole in memory, as the web does.
 */
class SealedBlob(val sealed: ByteArray, val key: ByteArray, val sha: ByteArray)

/** The format's, and the server's in its size check: the plain bytes of one chunk. */
private const val CHUNK = 65_536
private val AAD = "gom/blob/v1".encodeToByteArray()

private fun chunks(n: Int): Int = (n - 1) / CHUNK + 1

private fun sealedLength(n: Int): Long = n + TAG.toLong() * chunks(n)

/** `at` as 11 bytes big-endian, then whether it is the last chunk. */
private fun chunkNonce(at: Int, last: Boolean) = ByteArray(NONCE).also {
    for (i in 0 until 4) it[7 + i] = (at ushr (24 - 8 * i)).toByte()
    it[11] = if (last) 1 else 0
}

/** The key is made here and nowhere else, so no two blobs share one. A retry sends the same `sealed` again. */
fun sealBlob(plain: ByteArray, random: Random = secureRandom): SealedBlob {
    require(plain.isNotEmpty()) { "An empty file is not sealed." }
    val key = random(32)
    val sealed = ByteArray(Math.toIntExact(sealedLength(plain.size)))
    val count = chunks(plain.size)
    for (at in 0 until count) {
        val from = at * CHUNK
        val chunk = encrypt(key, chunkNonce(at, at == count - 1), AAD, plain, from, minOf(CHUNK, plain.size - from))
        chunk.copyInto(sealed, at * (CHUNK + TAG))
    }
    return SealedBlob(sealed, key, sha256(sealed))
}

/**
 * The whole file, or nothing: null when the length is not that of `n` bytes sealed, the blob is not the one `sha` names, or any
 * chunk does not open in its place, the last one as the last (E2E-74).
 */
fun openBlob(sealed: ByteArray, key: ByteArray, sha: ByteArray, n: Int): ByteArray? {
    if (n <= 0 || sealed.size.toLong() != sealedLength(n) || !sha256(sealed).contentEquals(sha) || key.size != 32) return null
    val plain = ByteArray(n)
    val count = chunks(n)
    for (at in 0 until count) {
        val from = at * (CHUNK + TAG)
        val chunk = decrypt(key, chunkNonce(at, at == count - 1), AAD, sealed, from, minOf(CHUNK + TAG, sealed.size - from)) ?: return null
        chunk.copyInto(plain, at * CHUNK)
    }
    return plain
}
