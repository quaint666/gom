package io.github.quaint666.gom.core.e2e

import io.github.quaint666.gom.mls.Before
import io.github.quaint666.gom.mls.Chat
import io.github.quaint666.gom.mls.Listed
import io.github.quaint666.gom.mls.Me
import io.github.quaint666.gom.mls.MemberList
import io.github.quaint666.gom.mls.MlsException
import io.github.quaint666.gom.mls.Package
import io.github.quaint666.gom.mls.Person
import io.github.quaint666.gom.mls.Restarted
import java.util.Base64
import io.github.quaint666.gom.mls.active as mlsActive
import io.github.quaint666.gom.mls.apply as mlsApply
import io.github.quaint666.gom.mls.certify as mlsCertify
import io.github.quaint666.gom.mls.contentKey as mlsContentKey
import io.github.quaint666.gom.mls.create as mlsCreate
import io.github.quaint666.gom.mls.groupInfo as mlsGroupInfo
import io.github.quaint666.gom.mls.hpkeOpen as mlsHpkeOpen
import io.github.quaint666.gom.mls.hpkePublicKey as mlsHpkePublicKey
import io.github.quaint666.gom.mls.hpkeSeal as mlsHpkeSeal
import io.github.quaint666.gom.mls.infoList as mlsInfoList
import io.github.quaint666.gom.mls.join as mlsJoin
import io.github.quaint666.gom.mls.keyNumber as mlsKeyNumber
import io.github.quaint666.gom.mls.memberList as mlsMemberList
import io.github.quaint666.gom.mls.members as mlsMembers
import io.github.quaint666.gom.mls.newPackage as mlsNewPackage
import io.github.quaint666.gom.mls.packageFitsGroups as mlsPackageFitsGroups
import io.github.quaint666.gom.mls.packageLeaf as mlsPackageLeaf
import io.github.quaint666.gom.mls.publicKey as mlsPublicKey
import io.github.quaint666.gom.mls.sign as mlsSign
import io.github.quaint666.gom.mls.step as mlsStep
import io.github.quaint666.gom.mls.suite as mlsSuite
import io.github.quaint666.gom.mls.verify as mlsVerify
import io.github.quaint666.gom.mls.welcomed as mlsWelcomed

/** Ed25519 by the MLS library's Rust: Android has its own only from API 33. */
val phoneVerify: Verify = { publicKey, message, signature -> mlsVerify(publicKey, message, signature) }

/** Signs with a device's key. */
fun phoneSign(deviceSecret: ByteArray): Sign = { message -> mlsSign(deviceSecret, message) }

/** A library call, its refusals as [MlsRefused]. */
private fun <T> checked(call: () -> T): T = try {
    call()
} catch (e: MlsException) {
    throw MlsRefused(e)
}

private fun me(identity: Identity) =
    Me(identity.userId, identity.deviceId, identity.deviceSecret, identity.devicePublic, identity.certificate)

/** An account key as the server writes it. */
private fun key(text: String): ByteArray = try {
    Base64.getDecoder().decode(text)
} catch (e: IllegalArgumentException) {
    throw MlsRefused(e)
}

/**
 * The chat as the library takes it. A changed key that waits is told only to a group's catching up: every step of this device's own
 * is stopped before the library is asked.
 */
private fun chatOf(chat: MlsChat) = Chat(chat.id, chat.group, chat.people.map {
    Person(it.userId, key(it.accountKey), it.earlierKeys.map(::key), it.liveDevices, it.waitingKey?.let(::key))
})

private fun keyList(list: MemberList) = KeyList(list.base.toLong(), list.people.associate { person ->
    person.userId to ListEntry(person.accountKey?.let { Base64.getEncoder().encodeToString(it) }, person.first.toLong())
})

private fun memberList(list: KeyList) = MemberList(list.base.toUInt(), list.people.map { (id, entry) ->
    Listed(id, entry.key?.let(::key), entry.first.toUInt())
})

private fun heldBefore(held: Held) =
    Before(held.list?.let(::memberList), held.restart?.let { Restarted(it.number.toULong(), it.by) })

/** The keys of a new device, by the MLS library. */
object PhoneDeviceCrypto : DeviceCrypto {
    override fun publicKey(secret: ByteArray): ByteArray = checked { mlsPublicKey(secret) }

    override fun certify(accountSecret: ByteArray, userId: String, deviceId: String, devicePublic: ByteArray): ByteArray =
        checked { mlsCertify(accountSecret, userId, deviceId, devicePublic) }

    override fun newPackage(identity: Identity): HeldPackage = checked {
        mlsNewPackage(me(identity)).let { HeldPackage(it.published, it.secret) }
    }

    override fun fitsGroups(published: ByteArray): Boolean = mlsPackageFitsGroups(published)
}

/** HPKE by the MLS library's Rust: Android has X25519 only from API 33. */
object PhoneHpke : Hpke {
    override fun publicKey(seed: ByteArray): ByteArray = checked { mlsHpkePublicKey(seed) }

    override fun seal(recipient: ByteArray, info: ByteArray, plain: ByteArray): ByteArray = checked { mlsHpkeSeal(recipient, info, plain) }

    override fun open(seed: ByteArray, info: ByteArray, sealed: ByteArray): ByteArray? = try {
        mlsHpkeOpen(seed, info, sealed)
    } catch (_: MlsException) {
        null
    }
}

/** The library as the encrypted chats use it. */
object PhoneCrypto : E2eCrypto, DeviceCrypto by PhoneDeviceCrypto {
    override val verify: Verify get() = phoneVerify
    override val hpke: Hpke get() = PhoneHpke
    override fun sign(secret: ByteArray): Sign = phoneSign(secret)
    override fun mls(identity: Identity): ChatMls = PhoneMls(identity)
}

/** [ChatMls] on `android/mls/`, for the device [identity] names. */
class PhoneMls(private val identity: Identity) : ChatMls {
    override val suite: Int get() = mlsSuite().toInt()

    /** Only a one-to-one chat's: this app does not make a group's first keys ([GroupSync]). */
    override fun create(chat: MlsChat): ByteArray = checked { mlsCreate(me(identity), chatOf(chat), null) }

    override fun join(chat: MlsChat, info: ByteArray, floor: Long, before: Held?): MlsJoined = checked {
        mlsJoin(me(identity), chatOf(chat), info, floor.toULong(), before?.let(::heldBefore))
            .let { MlsJoined(it.state, it.commit, it.resync) }
    }

    override fun welcomed(chat: MlsChat, welcome: ByteArray, held: HeldPackage, floor: Long, before: Held?): ByteArray = checked {
        mlsWelcomed(chatOf(chat), welcome, Package(held.published, held.secret), floor.toULong(), before?.let(::heldBefore))
    }

    override fun apply(state: ByteArray, chat: MlsChat, commit: ByteArray): ByteArray =
        checked { mlsApply(state, chatOf(chat), commit).state }

    override fun step(state: ByteArray, chat: MlsChat, remove: List<Long>, add: List<ByteArray>, list: KeyList?): MlsStep = checked {
        mlsStep(me(identity), state, chatOf(chat), remove.map { it.toUInt() }, add, list?.let(::memberList))
            .let { MlsStep(it.state, it.commit, it.welcome) }
    }

    override fun list(state: ByteArray): KeyList? = checked { mlsMemberList(state)?.let(::keyList) }

    override fun infoList(chat: String, info: ByteArray): KeyList? = checked { mlsInfoList(chat, info)?.let(::keyList) }

    override fun active(state: ByteArray): Boolean = checked { mlsActive(state) }

    override fun keyNumber(state: ByteArray): Long = checked { mlsKeyNumber(state).toLong() }

    override fun contentKey(state: ByteArray): ByteArray = checked { mlsContentKey(state) }

    override fun groupInfo(state: ByteArray): ByteArray = checked { mlsGroupInfo(me(identity), state) }

    override fun members(state: ByteArray): List<MlsMember> = checked {
        mlsMembers(state).map { MlsMember(it.index.toLong(), leaf(it.leaf)) }
    }

    override fun packageLeaf(published: ByteArray): Leaf? = mlsPackageLeaf(published)?.let(::leaf)

    private fun leaf(of: io.github.quaint666.gom.mls.Leaf) = Leaf(of.userId, of.deviceId, of.publicKey, of.certificate)
}
