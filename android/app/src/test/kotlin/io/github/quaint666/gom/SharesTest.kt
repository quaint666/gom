package io.github.quaint666.gom

import java.io.ByteArrayInputStream
import java.io.File
import java.io.IOException
import java.nio.file.Files
import org.json.JSONObject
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
    private fun tokenOf(json: String, i: Int = 0) = JSONObject(json).getJSONArray("files").getJSONObject(i).getString("url").removePrefix(Origins.SHARE_PATH)

    // Requirement: PLT-10
    @Test fun a_share_is_copied_and_told_to_the_page_with_an_address_for_each_file() {
        assertTrue(shares.receive("xem cái này", listOf(source("anh.jpg", "JPEG"), source("b.txt", "hi", "text/plain"))).kept)
        val told = JSONObject(shares.pending()!!)
        assertEquals("share", told.getString("t"))
        assertEquals("xem cái này", told.getString("text"))
        val files = told.getJSONArray("files")
        assertEquals(2, files.length())
        assertEquals("anh.jpg", files.getJSONObject(0).getString("name"))
        assertEquals("image/jpeg", files.getJSONObject(0).getString("type"))
        assertTrue(files.getJSONObject(0).getString("url").startsWith("/app-share/"))
        assertEquals("JPEG", shares.open(tokenOf(told.toString()))!!.file.readText())
        assertEquals("hi", shares.open(tokenOf(told.toString(), 1))!!.file.readText())
    }

    // Requirement: PLT-10
    @Test fun words_alone_are_a_share_and_nothing_at_all_is_not() {
        assertTrue(shares.receive("chào", emptyList()).kept)
        assertEquals(0, JSONObject(shares.pending()!!).getJSONArray("files").length())
        assertFalse(shares.receive("   ", emptyList()).kept)
        assertNull(shares.pending())   // the empty one replaced the earlier
    }

    // Requirement: PLT-10
    @Test fun a_file_that_cannot_be_read_is_left_out_and_the_rest_kept() {
        val unreadable = ShareSource("x.jpg", "image/jpeg") { throw SecurityException("grant ended") }
        val missing = ShareSource("y.jpg", "image/jpeg") { null }
        val broken = ShareSource("z.jpg", "image/jpeg") { object : java.io.InputStream() { override fun read(): Int = throw IOException("gone") } }
        assertTrue(shares.receive("", listOf(unreadable, missing, broken, source("ok.jpg", "OK"))).kept)
        val told = shares.pending()!!
        assertEquals(1, JSONObject(told).getJSONArray("files").length())
        assertEquals("ok.jpg", JSONObject(told).getJSONArray("files").getJSONObject(0).getString("name"))
        assertFalse(shares.receive("", listOf(unreadable)).kept)
    }

    // Requirement: PLT-10
    @Test fun only_a_token_that_was_given_opens_a_file() {
        shares.receive("", listOf(source("a.jpg", "A")))
        assertNull(shares.open("6f1e2d3c-4b5a-4968-8776-655443322110"))
        assertNull(shares.open("../../etc/passwd"))
        assertNull(shares.open(""))
    }

    // Requirement: PLT-10
    @Test fun a_new_share_replaces_the_old_and_its_copies_go() {
        shares.receive("", listOf(source("a.jpg", "A")))
        val first = tokenOf(shares.pending()!!)
        val firstFile = shares.open(first)!!.file
        shares.receive("", listOf(source("b.jpg", "B")))
        assertNull(shares.open(first))
        assertFalse(firstFile.exists())
        assertNotEquals(first, tokenOf(shares.pending()!!))
    }

    // Requirement: PLT-10
    @Test fun done_deletes_the_copies_and_the_share() {
        shares.receive("chào", listOf(source("a.jpg", "A")))
        val file = shares.open(tokenOf(shares.pending()!!))!!.file
        shares.drop()
        assertNull(shares.pending())
        assertFalse(file.exists())
        assertEquals(0, dir.walkTopDown().count { it.isFile })
    }

    // Requirement: PLT-10
    @Test fun a_share_nobody_chose_a_conversation_for_goes_after_its_time() {
        shares.receive("chào", listOf(source("a.jpg", "A")))
        val token = tokenOf(shares.pending()!!)
        val file = shares.open(token)!!.file
        clock += Shares.KEEP_MS
        assertNotNull(shares.pending())   // exactly at the end it still waits
        clock += 1
        assertNull(shares.open(token))
        assertNull(shares.pending())
        assertFalse(file.exists())
    }

    // Requirement: PLT-10
    @Test fun a_share_is_kept_for_15_minutes() {
        assertEquals(15 * 60 * 1000L, Shares.KEEP_MS)
    }

    // Requirement: PLT-10
    @Test fun at_most_the_bound_is_copied_and_a_new_process_empties_the_folder() {
        shares.receive("", List(Shares.MAX_FILES + 5) { source("f$it.jpg", "x") })
        assertEquals(Shares.MAX_FILES, JSONObject(shares.pending()!!).getJSONArray("files").length())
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
        val held = Shares(dir, { session }) { clock }
        held.receive("chào", listOf(source("a.jpg", "A")))
        val token = tokenOf(held.pending()!!)
        session = null
        assertNull(held.pending())
        session = "b"
        assertNull(held.pending())
        assertNull(held.open(token))
    }

    // Requirement: PLT-32
    @Test fun a_share_made_while_signed_out_waits_for_the_sign_in() {
        var session: String? = null
        val held = Shares(dir, { session }) { clock }
        held.receive("chào", emptyList())
        session = "a"
        assertNotNull(held.pending())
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
