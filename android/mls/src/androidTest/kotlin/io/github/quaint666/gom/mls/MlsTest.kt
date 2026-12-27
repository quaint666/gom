package io.github.quaint666.gom.mls

import android.system.Os
import android.system.OsConstants
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

/** The library as Kotlin calls it, on a device: the rules themselves are tested in rust/tests. */
class MlsTest {
    private val chat = "chat-1"
    private fun key(seed: Int) = ByteArray(32) { seed.toByte() }

    private fun device(user: String, seed: Int, account: Int): Me {
        val public = publicKey(key(seed))
        return Me(user, "phone-$user", key(seed), public, certify(key(account), user, "phone-$user", public))
    }

    private val people = listOf("1" to 1, "2" to 2).map { (user, account) ->
        Person(user, publicKey(key(account)), emptyList(), listOf("phone-$user"), null)
    }
    private val direct = Chat(chat, false, people)

    // no requirement: the emulator this runs on is the one it claims to be
    @Test
    fun runsWithSixteenKilobytePages() {
        assertEquals(16384L, Os.sysconf(OsConstants._SC_PAGESIZE))
    }

    // no requirement: the binding itself
    @Test
    fun twoDevicesReachTheSameKey() {
        val an = device("1", 11, 1)
        val package_ = newPackage(device("2", 21, 2))
        val step = step(an, create(an, direct, null), direct, emptyList(), listOf(package_.published), null)
        val joined = welcomed(direct, step.welcome!!, package_, 0uL, null)
        assertArrayEquals(sealingKey(step.state, direct).key, contentKey(joined))
        assertEquals(2uL, keyNumber(joined))
        assertEquals(listOf("phone-1", "phone-2"), members(joined).map { it.leaf.deviceId })
    }

    // Requirement: E2E-44
    @Test
    fun anUncertifiedDeviceIsRefusedAsAnException() {
        assertThrows(MlsException.Refused::class.java) { create(device("1", 11, 9), direct, null) }
    }

    // no requirement: the binding of the member list; its rules are tested in rust/tests
    @Test
    fun aGroupsMemberListCrossesTheBinding() {
        val an = "11111111-1111-4111-8111-111111111111"
        val account = publicKey(key(1))
        val group = Chat(chat, true, listOf(Person(an, account, emptyList(), listOf("phone-$an"), null)))
        val list = MemberList(0u, listOf(Listed(an, account, 1u)))
        val read = memberList(create(device(an, 11, 1), group, list))!!
        assertArrayEquals(encodeList(list), encodeList(read))
    }
}
