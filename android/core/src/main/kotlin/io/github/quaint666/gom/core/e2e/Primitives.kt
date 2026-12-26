package io.github.quaint666.gom.core.e2e

import java.nio.ByteBuffer
import java.security.GeneralSecurityException
import java.security.MessageDigest
import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.Mac
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

// What every sealed format is made of, as the web's Scripts/e2e: HKDF-SHA-256, AES-256-GCM with a 16-byte tag, SHA-256.

internal const val NONCE = 12
internal const val TAG = 16

/** `n` random bytes. A test gives its own, to make the shared vectors' bytes. */
typealias Random = (n: Int) -> ByteArray

private val random = SecureRandom()
val secureRandom: Random = { n -> ByteArray(n).also(random::nextBytes) }

/** An Ed25519 signature by this device's key, which the MLS library holds (Android has Ed25519 itself only from API 33). */
typealias Sign = (message: ByteArray) -> ByteArray

/** Whether `signature` is the Ed25519 signature of `message` under `publicKey`. */
typealias Verify = (publicKey: ByteArray, message: ByteArray, signature: ByteArray) -> Boolean

/** Each part behind its length, so no two lists of parts make the same bytes. */
internal fun framed(vararg parts: Any): ByteArray {
    val all = parts.map { it as? ByteArray ?: (it as String).encodeToByteArray() }
    val whole = ByteBuffer.allocate(all.sumOf { 4 + it.size })
    for (part in all) whole.putInt(part.size).put(part)
    return whole.array()
}

internal fun sha256(bytes: ByteArray): ByteArray = MessageDigest.getInstance("SHA-256").digest(bytes)

private fun hmac(key: ByteArray, data: ByteArray): ByteArray =
    Mac.getInstance("HmacSHA256").run {
        init(SecretKeySpec(key, "HmacSHA256"))
        doFinal(data)
    }

/** HKDF-SHA-256 with an empty salt, for one block of 32 bytes. */
internal fun hkdf(root: ByteArray, info: ByteArray): ByteArray = hmac(hmac(ByteArray(32), root), info + 1.toByte())

private fun gcm(mode: Int, key: ByteArray, nonce: ByteArray, aad: ByteArray, data: ByteArray, offset: Int, length: Int): ByteArray =
    Cipher.getInstance("AES/GCM/NoPadding").run {
        init(mode, SecretKeySpec(key, "AES"), GCMParameterSpec(TAG * 8, nonce))
        updateAAD(aad)
        doFinal(data, offset, length)
    }

internal fun encrypt(key: ByteArray, nonce: ByteArray, aad: ByteArray, data: ByteArray, offset: Int = 0, length: Int = data.size): ByteArray =
    gcm(Cipher.ENCRYPT_MODE, key, nonce, aad, data, offset, length)

/** Null when it does not open under this key, nonce and data. */
internal fun decrypt(key: ByteArray, nonce: ByteArray, aad: ByteArray, data: ByteArray, offset: Int = 0, length: Int = data.size): ByteArray? =
    try {
        gcm(Cipher.DECRYPT_MODE, key, nonce, aad, data, offset, length)
    } catch (_: GeneralSecurityException) {
        null
    }

/** A nonce, then what it sealed. */
internal fun sealWithNonce(key: ByteArray, aad: ByteArray, data: ByteArray, random: Random): ByteArray {
    val nonce = random(NONCE)
    return nonce + encrypt(key, nonce, aad, data)
}

internal fun openWithNonce(key: ByteArray, aad: ByteArray, sealed: ByteArray): ByteArray? =
    if (sealed.size < NONCE + TAG) null else decrypt(key, sealed.copyOf(NONCE), aad, sealed, NONCE, sealed.size - NONCE)
