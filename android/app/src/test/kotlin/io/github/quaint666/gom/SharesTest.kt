package io.github.quaint666.gom

import java.io.ByteArrayInputStream
import java.io.File
import java.io.IOException
import java.nio.file.Files
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class SharesTest {
    private lateinit var dir: File
    private var clock = 1_000L
    private lateinit var shares: Shares

    @Before fun start() {
        dir = Files.createTempDirectory("shares").toFile()
        shares = Shares(dir) { clock }
    }

    @After fun end() { dir.deleteRecursively() }

    private fun source(name: String, content: String, type: String = "image/jpeg") = ShareSource(name, type) { ByteArrayInputStream(content.toByteArray()) }
    private fun token(i: Int = 0) = shares.held()!!.files[i].token

    // Requirement: PLT-10
    @Test fun a_share_is_copied_and_held_with_the_words_and_each_file() {
        assertTrue(shares.receive("xem cái này", listOf(source("anh.jpg", "JPEG"), source("b.txt", "hi", "text/plain"))).kept)
        val held = shares.held()!!
        assertEquals("xem cái này", held.text)
        assertEquals(listOf("anh.jpg" to "image/jpeg", "b.txt" to "text/plain"), held.files.map { it.name to it.type })
        assertEquals(listOf("JPEG", "hi"), held.files.map { it.file.readText() })
    }

    // Requirement: PLT-10
    @Test fun words_alone_are_a_share_and_nothing_at_all_is_not() {
        assertTrue(shares.receive("chào", emptyList()).kept)
        assertEquals(0, shares.held()!!.files.size)
        assertFalse(shares.receive("   ", emptyList()).kept)
        assertNull(shares.held())   // the empty one replaced the earlier
    }

    // Requirement: PLT-10
    @Test fun a_file_that_cannot_be_read_is_left_out_and_the_rest_kept() {
        val unreadable = ShareSource("x.jpg", "image/jpeg") { throw SecurityException("grant ended") }
        val missing = ShareSource("y.jpg", "image/jpeg") { null }
        val broken = ShareSource("z.jpg", "image/jpeg") { object : java.io.InputStream() { override fun read(): Int = throw IOException("gone") } }
        assertTrue(shares.receive("", listOf(unreadable, missing, broken, source("ok.jpg", "OK"))).kept)
        assertEquals(listOf("ok.jpg"), shares.held()!!.files.map { it.name })
        assertFalse(shares.receive("", listOf(unreadable)).kept)
    }

    // Requirement: PLT-10
    @Test fun a_new_share_replaces_the_old_and_its_copies_go() {
        shares.receive("", listOf(source("a.jpg", "A")))
        val first = token()
        val firstFile = shares.open(first)!!.file
        shares.receive("", listOf(source("b.jpg", "B")))
        assertNull(shares.open(first))
        assertFalse(firstFile.exists())
        assertNotEquals(first, token())
    }

    // Requirement: PLT-10
    @Test fun done_deletes_the_copies_and_the_share() {
        shares.receive("chào", listOf(source("a.jpg", "A")))
        val file = shares.held()!!.files.single().file
        shares.drop()
        assertNull(shares.held())
        assertFalse(file.exists())
        assertEquals(0, dir.walkTopDown().count { it.isFile })
    }

    // Requirement: PLT-10
    @Test fun a_share_nobody_chose_a_conversation_for_goes_after_its_time() {
        shares.receive("chào", listOf(source("a.jpg", "A")))
        val file = shares.held()!!.files.single().file
        clock += Shares.KEEP_MS
        assertNotNull(shares.held())   // exactly at the end it still waits
        clock += 1
        assertNull(shares.held())
        assertFalse(file.exists())
    }

    // Requirement: PLT-10
    @Test fun a_share_is_kept_for_15_minutes() {
        assertEquals(15 * 60 * 1000L, Shares.KEEP_MS)
    }

    // Requirement: PLT-10
    @Test fun at_most_the_bound_is_copied_and_a_new_process_empties_the_folder() {
        shares.receive("", List(Shares.MAX_FILES + 5) { source("f$it.jpg", "x") })
        assertEquals(Shares.MAX_FILES, shares.held()!!.files.size)
        assertTrue(dir.walkTopDown().any { it.isFile })
        Shares(dir) { clock }   // a process that starts again
        assertFalse(dir.walkTopDown().any { it.isFile })
    }

    // Requirement: PLT-10
    @Test fun how_many_files_could_not_be_taken_is_said() {
        val missing = ShareSource("y.jpg", "image/jpeg") { null }
        assertEquals(Received(kept = true, leftOut = 1), shares.receive("", listOf(missing, source("ok.jpg", "OK"))))
        assertEquals(Received(kept = true, leftOut = 5), shares.receive("", List(Shares.MAX_FILES + 5) { source("f$it.jpg", "x") }))
    }

    // Requirement: PLT-32
    @Test fun a_share_made_while_signed_in_is_not_offered_after_that_sign_in_ends() {
        var session: String? = "a"
        val kept = Shares(dir, { session }) { clock }
        kept.receive("chào", listOf(source("a.jpg", "A")))
        val token = kept.held()!!.files.single().token
        session = null
        assertNull(kept.held())
        session = "b"
        assertNull(kept.held())
        assertNull(kept.open(token))
    }

    // Requirement: PLT-32
    @Test fun a_share_made_while_signed_out_waits_for_the_sign_in() {
        var session: String? = null
        val kept = Shares(dir, { session }) { clock }
        kept.receive("chào", emptyList())
        session = "a"
        assertNotNull(kept.held())
    }

    private fun assertNotNull(x: Any?) = org.junit.Assert.assertNotNull(x)

    // Requirement: PLT-10
    @Test fun coming_back_to_the_app_deletes_a_copy_that_is_too_old_though_nothing_asked_for_it() {
        assertTrue(shares.receive("", listOf(source("anh.jpg", "JPEG"))).kept)
        fun copies() = dir.walkTopDown().count { it.isFile }
        clock += Shares.KEEP_MS
        shares.sweep()
        assertEquals(1, copies())   // not yet past its time
        clock += 1
        shares.sweep()
        assertEquals(0, copies())
    }
}
