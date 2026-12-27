package io.github.quaint666.gom.core

import java.io.File
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class MediaKeptTest {
    @get:Rule val folder = TemporaryFolder()

    private fun kept(most: Long = 100) = MediaKept(File(folder.root, "media")) { most }

    private fun read(kept: MediaKept, name: String) = kept.get(name)?.let { held -> held.bytes.use { it.readBytes() } }

    // Requirement: MED-45
    @Test
    fun what_was_fetched_is_read_back_as_it_came_also_after_a_restart() {
        val sealed = byteArrayOf(0, 10, 2, -1)
        kept().put("a~one~whole", "application/octet-stream", sealed.inputStream())

        assertEquals("application/octet-stream", kept().get("a~one~whole")?.also { it.bytes.close() }?.said)
        assertArrayEquals(sealed, read(kept(), "a~one~whole"))
    }

    // Requirement: MED-45
    @Test
    fun past_the_ceiling_the_oldest_goes_and_one_too_large_is_not_kept() {
        val kept = kept(most = 100)
        kept.put("a~old~whole", "t", ByteArray(60).inputStream())
        File(folder.root, "media/a~old~whole").setLastModified(1_000)
        kept.put("a~new~whole", "t", ByteArray(60).inputStream())

        assertNull(read(kept, "a~old~whole"))
        assertNotNull(read(kept, "a~new~whole"))
        assertFalse(kept.put("a~huge~whole", "t", ByteArray(200).inputStream()))
        assertNull(read(kept, "a~huge~whole"))
    }

    // Requirement: MED-45
    @Test
    fun a_file_no_message_carries_goes_and_at_sign_out_all_of_them() {
        val kept = kept()
        kept.put("a~one~whole", "t", ByteArray(3).inputStream())
        kept.put("a~two~thumb", "t", ByteArray(3).inputStream())
        kept.put("p~avatars~face", "", ByteArray(3).inputStream())

        kept.keepOnly(setOf("two"))

        assertNull(read(kept, "a~one~whole"))
        assertNotNull(read(kept, "a~two~thumb"))
        assertNotNull(read(kept, "p~avatars~face"))
        kept.clear()
        assertNull(read(kept, "p~avatars~face"))
    }
}
