package io.github.quaint666.gom.core.e2e

import io.github.quaint666.gom.mls.linkOpen
import io.github.quaint666.gom.mls.linkPair
import io.github.quaint666.gom.mls.linkSeal

/** [LinkCrypto] on `android/mls/`: Android has X25519 only from API 33. */
object PhoneLinkCrypto : LinkCrypto {
    override fun pair(seed: ByteArray): Pair<ByteArray, ByteArray> = linkPair(seed).let { it.publicKey to it.secretKey }

    override fun seal(publicKey: ByteArray, info: ByteArray, plain: ByteArray): ByteArray = linkSeal(publicKey, info, plain)

    override fun open(secretKey: ByteArray, info: ByteArray, sealed: ByteArray): ByteArray? = linkOpen(secretKey, info, sealed)
}
