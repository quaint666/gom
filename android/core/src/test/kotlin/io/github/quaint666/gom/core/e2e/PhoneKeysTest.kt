package io.github.quaint666.gom.core.e2e

import io.github.quaint666.gom.core.Seal
import io.github.quaint666.gom.core.testSeal
import java.io.File
import java.io.IOException
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** The keys on the disk. That the seal's key is Android Keystore's is checked on a phone (PhoneE2eTest). */
class PhoneKeysTest {
    @get:Rule val folder = TemporaryFolder()
    private val seal = testSeal()
    private val dir by lazy { File(folder.root, "e2e") }

    private fun keys() = PhoneKeys(dir, seal)

    private fun anIdentity() = Identity("person-one", "d1", "device secret".encodeToByteArray(), "device public".encodeToByteArray(),
        "certificate".encodeToByteArray(), "account secret".encodeToByteArray(), "backup secret".encodeToByteArray())

    private fun filled() = keys().apply {
        belongTo("person-one")
        saveIdentity(anIdentity())
        saveState("c", "group state".encodeToByteArray())
        keep("c", 1, "content key".encodeToByteArray())
        savePackages(listOf(MadePackage(HeldPackage("published".encodeToByteArray(), "private half".encodeToByteArray()), 7)))
        savePin("person-two", Pin("their key", verified = true, earlier = listOf("old key"), mark = 2, chat = "c"))
        savePeer("c", "person-two")
    }

    // no requirement: speed
    @Test
    fun a_file_is_opened_once_and_again_only_after_it_changes() {
        var opened = 0
        val counted = object : Seal {
            override fun seal(clear: ByteArray) = seal.seal(clear)
            override fun open(sealed: ByteArray) = seal.open(sealed).also { opened++ }
        }
        val reader = PhoneKeys(dir, counted)
        reader.belongTo("person-one")
        reader.saveNote("n", "first")
        opened = 0

        assertEquals("first", reader.note("n"))
        assertEquals("first", reader.note("n"))
        assertEquals(1, opened)

        keys().saveNote("n", "second")
        assertEquals("second", reader.note("n"))
        keys().wipe()
        assertNull(reader.note("n"))
    }

    // Requirement: E2E-113
    @Test
    fun nothing_of_the_keys_or_of_whose_they_are_is_readable_on_the_disk() {
        filled()

        val written = dir.listFiles().orEmpty().joinToString("\n") { it.name + " " + it.readBytes().decodeToString() }
        for (word in listOf("secret", "private half", "group state", "content key", "their key", "person-one", "person-two", "identity")) {
            assertFalse(word, written.contains(word))
        }
    }

    // Requirement: E2E-113
    @Test
    fun what_was_kept_is_there_after_a_restart() {
        filled()

        val again = keys()

        assertEquals("account secret", again.identity()?.accountSecret?.decodeToString())
        assertEquals("group state", again.state("c")?.decodeToString())
        assertEquals("content key", again.contentKey("c", 1)?.decodeToString())
        assertEquals("private half", again.packages().single().held.secret.decodeToString())
        assertEquals(Pin("their key", verified = true, earlier = listOf("old key"), mark = 2, chat = "c"), again.pin("person-two"))
        assertEquals("person-two", again.peer("c"))
    }

    // no requirement: that a content key is only ever added is the design's (docs/encryption.md §3)
    @Test
    fun a_content_key_is_never_replaced() {
        val keys = filled()

        keys.keep("c", 1, "another".encodeToByteArray())

        assertEquals("content key", keys.contentKey("c", 1)?.decodeToString())
    }

    // Requirement: E2E-15
    @Test
    fun wiped_keys_are_gone_and_a_late_write_does_not_bring_them_back() {
        val keys = filled()

        keys.wipe()

        assertNull(keys.identity())
        assertNull(keys.contentKey("c", 1))
        assertThrows(IOException::class.java) { keys.saveState("c", "late".encodeToByteArray()) }
        assertTrue(dir.listFiles().orEmpty().isEmpty())
    }

    // no requirement: one person's keys at a time, as the web's browser (E2E-26 is the web's)
    @Test
    fun another_persons_start_removes_the_keys() {
        val keys = filled()

        keys.belongTo("person-nine")

        assertNull(keys.identity())
        assertNull(keys.state("c"))
    }

    // Requirement: E2E-106
    @Test
    fun a_group_that_was_left_keeps_no_keys_and_another_keeps_its_own() {
        val keys = keys().apply { belongTo("person-one") }
        for (chat in listOf("gone", "kept")) {
            keys.saveState(chat, "state".encodeToByteArray())
            keys.keep(chat, 3, "content key".encodeToByteArray())
        }

        keys.forget("gone")

        assertNull(keys.state("gone"))
        assertNull(keys.contentKey("gone", 3))
        assertNotNull(keys.contentKey("kept", 3))
    }

    // Requirement: E2E-113
    @Test
    fun a_changed_or_swapped_file_is_not_read_as_a_key() {
        val keys = keys().apply { belongTo("person-one") }
        val before = dir.listFiles().orEmpty().toSet()
        keys.saveState("a", "state of a".encodeToByteArray())
        val a = (dir.listFiles().orEmpty().toSet() - before).single()
        keys.saveState("b", "state of b".encodeToByteArray())
        val b = (dir.listFiles().orEmpty().toSet() - before - a).single()

        b.writeBytes(a.readBytes())
        a.writeBytes(byteArrayOf(1, 2, 3))

        assertThrows(KeysUnreadable::class.java) { keys.state("a") }
        assertThrows(KeysUnreadable::class.java) { keys.state("b") }
    }
}
