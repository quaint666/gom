package io.github.quaint666.gom.core.e2e

import androidx.test.platform.app.InstrumentationRegistry
import io.github.quaint666.gom.core.Gom
import io.github.quaint666.gom.core.phoneKeys
import java.io.File
import java.util.Base64
import java.util.UUID
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/** The key sync on a phone: the MLS library itself, and the keys under Android Keystore. The server is the test's own. */
class PhoneE2eTest {
    private val context = InstrumentationRegistry.getInstrumentation().targetContext
    private val folders = mutableListOf<String>()

    @After
    fun remove() {
        folders.forEach { File(context.noBackupFilesDir, it).deleteRecursively() }
    }

    private fun store(user: String, folder: String = "test-${UUID.randomUUID()}"): PhoneKeys {
        folders.add(folder)
        return phoneKeys(context, folder).apply { belongTo(user) }
    }

    private fun encode(bytes: ByteArray) = Base64.getEncoder().encodeToString(bytes)

    private val accounts = mapOf("person-an" to ByteArray(32) { 1 }, "person-binh" to ByteArray(32) { 2 })

    private fun identity(user: String, account: String = user): Identity {
        val secret = ByteArray(32) { (user.last().code + 20).toByte() }
        val public = PhoneDeviceCrypto.publicKey(secret)
        val accountSecret = accounts.getValue(account)
        val certificate = PhoneDeviceCrypto.certify(accountSecret, user, "d-$user", public)
        return Identity(user, "d-$user", secret, public, certificate, accountSecret, ByteArray(32))
    }

    /** One one-to-one chat's keys, as far as these two devices ask. */
    private inner class Server(private val devices: List<Identity>) : KeyServer {
        val packages = mutableMapOf<String, ByteArray>()
        var steps = listOf<NewStep>()

        override fun read(chat: String, after: Long): ServerChat {
            val people = devices.map {
                ChatPerson(it.userId, encode(PhoneDeviceCrypto.publicKey(accounts.getValue(it.userId))), emptyList(),
                    listOf(PublicDevice(it.deviceId, it.devicePublic, it.certificate, true, packages[it.deviceId])))
            }
            val welcome = steps.indexOfLast { it.welcome != null }.takeIf { it >= 0 }?.let { Welcome(it + 1L, steps[it].welcome!!) }
            return ServerChat(steps.lastOrNull()?.suite, steps.size.toLong(), steps.lastOrNull()?.groupInfo,
                steps.drop(after.toInt()).mapNotNull { it.commit }, welcome, people, null)
        }

        override fun step(chat: String, number: Long, step: NewStep): StepAnswer {
            if (number != steps.size + 1L) return StepAnswer.LOST
            steps = steps + step
            return StepAnswer.TAKEN
        }
    }

    private fun sync(server: Server, store: PhoneKeys, me: Identity, packages: List<HeldPackage> = emptyList()) =
        ChatSync(server, store, PhoneMls(me), OwnDevice(me.userId, me.deviceId, me.devicePublic, me.certificate), phoneVerify)
            .sync("chat-1", packages)

    // Requirement: E2E-50
    @Test
    fun a_device_that_is_away_is_added_and_reaches_the_same_key() {
        val (an, binh) = identity("person-an") to identity("person-binh")
        val server = Server(listOf(an, binh))
        val held = PhoneDeviceCrypto.newPackage(binh)
        server.packages[binh.deviceId] = held.published
        val binhStore = store("person-binh")

        val first = sync(server, store("person-an"), an) as Sync.Ready
        val second = sync(server, binhStore, binh, listOf(held)) as Sync.Ready

        assertEquals(first.number, second.number)
        assertArrayEquals(first.key, second.key)
        assertArrayEquals(second.key, binhStore.contentKey("chat-1", second.number))
    }

    // Requirement: E2E-44
    @Test
    fun the_librarys_refusal_of_an_uncertified_device_arrives_as_one() {
        val me = identity("person-an", account = "person-binh")
        val chat = MlsChat("chat-1", listOf(MlsPerson(me.userId,
            encode(PhoneDeviceCrypto.publicKey(accounts.getValue("person-an"))), emptyList(), listOf(me.deviceId))))

        assertThrows(MlsRefused::class.java) { PhoneMls(me).create(chat) }
    }

    // no requirement: the binding of the library's Ed25519; what is signed is the formats' (SealedFormatsTest)
    @Test
    fun a_devices_signature_is_checked_by_its_public_key_only() {
        val me = identity("person-an")
        val signature = phoneSign(me.deviceSecret)("words".encodeToByteArray())

        assertTrue(phoneVerify(me.devicePublic, "words".encodeToByteArray(), signature))
        assertFalse(phoneVerify(identity("person-binh").devicePublic, "words".encodeToByteArray(), signature))
    }

    // Requirement: E2E-113
    @Test
    fun the_keys_are_sealed_by_android_keystore_where_no_backup_reaches() {
        val folder = "test-${UUID.randomUUID()}"
        val me = identity("person-an")
        store("person-an", folder).saveIdentity(me)

        assertArrayEquals(me.accountSecret, phoneKeys(context, folder).identity()?.accountSecret)
        val files = File(context.noBackupFilesDir, folder).listFiles().orEmpty()
        assertTrue(files.isNotEmpty())
        assertFalse(files.any { encode(me.deviceSecret) in it.readBytes().decodeToString() || "person-an" in it.readBytes().decodeToString() })
    }

    // Requirement: E2E-15
    @Test
    fun an_account_that_is_gone_leaves_no_keys() {
        val gom = Gom.on(context, "https://gom.example", "1.0.0")
        val keys = checkNotNull(gom.keys)
        keys.belongTo("person-an")
        keys.saveIdentity(identity("person-an"))

        gom.account.deleted()

        assertNull(keys.identity())
    }
}
