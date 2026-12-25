package io.github.quaint666.gom.core

import java.security.GeneralSecurityException
import javax.crypto.Cipher
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** Encrypts what goes to the disk. */
interface Seal {
    fun seal(clear: ByteArray): ByteArray
    /** Null when it cannot be opened: changed, or sealed with a key that is gone. */
    fun open(sealed: ByteArray): ByteArray?
}

private const val TRANSFORMATION = "AES/GCM/NoPadding"
private const val IV_BYTES = 12
private const val TAG_BITS = 128

/** AES-GCM under [key]: the initialisation vector, which the cipher makes (Keystore insists), then the sealed bytes. */
class AesGcmSeal(private val key: () -> SecretKey) : Seal {
    override fun seal(clear: ByteArray): ByteArray {
        val cipher = Cipher.getInstance(TRANSFORMATION).apply { init(Cipher.ENCRYPT_MODE, key()) }
        return cipher.iv + cipher.doFinal(clear)
    }

    override fun open(sealed: ByteArray): ByteArray? {
        if (sealed.size <= IV_BYTES) return null
        return try {
            val cipher = Cipher.getInstance(TRANSFORMATION).apply { init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(TAG_BITS, sealed, 0, IV_BYTES)) }
            cipher.doFinal(sealed, IV_BYTES, sealed.size - IV_BYTES)
        } catch (_: GeneralSecurityException) {
            null
        }
    }
}
