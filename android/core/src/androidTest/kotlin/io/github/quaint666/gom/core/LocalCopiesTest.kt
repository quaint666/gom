package io.github.quaint666.gom.core

import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import java.util.UUID
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

// Requirement: MSG-65
class LocalCopiesTest {
    private val context = InstrumentationRegistry.getInstrumentation().targetContext
    private val name = "test-${UUID.randomUUID()}.db"
    private var time = 1_000L
    private val copies = LocalCopies(context, name) { time }
    private val file = File(context.noBackupFilesDir, name)

    @After
    fun remove() {
        copies.close()
        context.noBackupFilesDir.listFiles { found -> found.name.startsWith(name) }?.forEach(File::delete)
    }

    private fun event(number: Long, kind: String, id: String, body: String = "", more: JSONObject.() -> Unit = {}) =
        JSONObject().put("seq", number).put("kind", kind).put("message",
            JSONObject().put("id", id).put("seq", id.drop(1).toLong()).put("conversationId", "c").put("body", body).apply(more))

    private fun bodies() = copies.messages("c").map { it.optString("body") }

    private fun onDisk(words: String) = context.noBackupFilesDir.listFiles { found -> found.name.startsWith(name) }!!
        .any { words in it.readBytes().decodeToString() }

    // Requirement: MSG-66
    @Test
    fun a_message_waiting_to_be_sent_is_not_readable_on_the_disk() {
        val sealing = LocalCopies(context, name, testSeal()) { time }

        sealing.hold("c", "k1", JSONObject().put("clientId", "k1").put("body", "dinner at seven"))

        assertEquals("dinner at seven", sealing.outbox().single().second.getString("body"))
        sealing.close()
        assertFalse(onDisk("dinner at seven"))
    }

    // Requirement: MSG-66
    @Test
    fun a_trim_takes_the_kept_messages_and_leaves_what_waits_to_be_sent() {
        copies.apply("c", listOf(event(1, "created", "m1", "secretwordsone")))
        copies.hold("c", "k1", JSONObject().put("clientId", "k1").put("body", "still to go"))

        copies.trimmed("c")

        assertEquals(emptyList<String>(), bodies())
        assertEquals(1L, copies.cursor("c"))
        assertEquals(1, copies.outbox().size)
        assertFalse(onDisk("secretwordsone"))
    }

    @Test
    fun messages_are_found_again_after_a_restart_oldest_first_and_never_twice() {
        copies.apply("c", listOf(event(2, "created", "m2", "second"), event(1, "created", "m1", "first")))
        copies.apply("c", listOf(event(2, "created", "m2", "second")))
        copies.close()

        val again = LocalCopies(context, name) { time }
        assertEquals(listOf("first", "second"), again.messages("c").map { it.getString("body") })
        assertEquals(2L, again.cursor("c"))
        again.close()
    }

    @Test
    fun a_message_taken_back_leaves_no_words_in_the_file_also_where_it_was_quoted() {
        copies.apply("c", listOf(
            event(1, "created", "m1", "secretwordsone"),
            event(2, "created", "m2", "an answer") { put("reply", JSONObject().put("id", "m1").put("snippet", "secretwordsone")) },
        ))

        // Words that came with the notice of it are not kept either.
        copies.apply("c", listOf(event(3, "deleted", "m1", "secretwordsthree") { put("deleted", true) }))

        assertEquals(listOf("", "an answer"), bodies())
        assertFalse(onDisk("secretwordsthree"))
        assertFalse(onDisk("secretwordsone"))
        assertTrue(onDisk("an answer"))
    }

    @Test
    fun an_older_event_does_not_bring_taken_back_words_again() {
        copies.apply("c", listOf(event(3, "deleted", "m1") { put("deleted", true) }))

        copies.apply("c", listOf(event(1, "created", "m1", "secretwordsone")))

        assertEquals(listOf(""), bodies())
        assertEquals(3L, copies.cursor("c"))
    }

    @Test
    fun a_message_that_ran_out_leaves_the_file() {
        copies.apply("c", listOf(event(1, "created", "m1", "secretwordsone") { put("expiresAt", "1970-01-01T00:00:02Z") }))
        assertEquals(listOf("secretwordsone"), bodies())

        time = 2_000

        assertEquals(emptyList<String>(), bodies())
        assertFalse(onDisk("secretwordsone"))
    }

    @Test
    fun a_chat_left_and_a_sign_out_leave_nothing() {
        copies.belongTo("u1")
        copies.apply("c", listOf(event(1, "created", "m1", "secretwordsone")))
        copies.apply("d", listOf(event(1, "created", "m1", "secretwordstwo")))

        copies.forget("c")
        assertFalse(onDisk("secretwordsone"))
        copies.wipe()

        assertFalse(onDisk("secretwordstwo"))
        assertEquals(0L, copies.cursor("d"))
    }

    @Test
    fun another_person_signing_in_finds_nothing_and_the_same_one_everything() {
        copies.belongTo("u1")
        copies.apply("c", listOf(event(1, "created", "m1", "secretwordsone")))

        copies.belongTo("u1")
        assertEquals(listOf("secretwordsone"), bodies())
        copies.belongTo("u2")

        assertEquals(emptyList<String>(), bodies())
        assertFalse(onDisk("secretwordsone"))
    }

    private fun sealed(signature: String): JSONObject.() -> Unit = { put("sealed", JSONObject().put("signature", signature)) }

    // Requirement: MSG-66
    @Test
    fun opened_words_stay_with_their_message_and_go_when_it_changes_or_goes() {
        val words = byteArrayOf(1, 2, 3)
        fun keep(vararg ids: String) = ids.forEach { id ->
            val number = id.drop(1).toLong()
            copies.apply("c", listOf(event(number, "created", id, more = sealed("s-$id"))))
            copies.keepWords("c", "s-$id", words)
        }
        fun kept(signature: String) = copies.words("c", signature) != null
        keep("m1", "m2", "m3")

        // The same message fetched again keeps them.
        copies.apply("c", listOf(event(10, "updated", "m1", more = sealed("s-m1"))))
        assertTrue(kept("s-m1"))

        copies.apply("c", listOf(event(11, "updated", "m1", more = sealed("s-edited"))))
        copies.apply("c", listOf(event(12, "deleted", "m2", more = sealed("s-m2"))))
        copies.remove("c", "m3")
        assertFalse(kept("s-m1") || kept("s-edited") || kept("s-m2") || kept("s-m3"))

        // Not kept for a message the phone does not hold.
        copies.keepWords("c", "s-nobody", words)
        assertFalse(kept("s-nobody"))

        keep("m4")
        assertTrue(kept("s-m4"))
        copies.forgetWords()
        assertFalse(kept("s-m4"))
    }

    // Requirement: MSG-66
    @Test
    fun opened_reactions_stay_with_their_message_through_changes_and_go_with_it() {
        val felt = byteArrayOf(4, 5)
        copies.apply("c", listOf(event(1, "created", "m1", more = sealed("s-m1")), event(2, "created", "m2", more = sealed("s-m2"))))
        copies.keepReactions("c", "m1", felt)
        copies.keepReactions("c", "m2", felt)

        // A new reaction or an edit writes the message again.
        copies.apply("c", listOf(event(3, "updated", "m1", more = sealed("s-edited"))))
        assertTrue(copies.reactions("c", "m1") != null)

        copies.apply("c", listOf(event(4, "deleted", "m1", more = sealed("s-edited"))))
        assertTrue(copies.reactions("c", "m1") == null)
        copies.forgetWords()
        assertTrue(copies.reactions("c", "m2") == null)
    }

    // Requirement: MED-45
    @Test
    fun what_is_still_carried_is_told_when_a_message_goes() {
        var left = setOf("none yet")
        copies.left = { left = it }
        val file: (String) -> JSONObject.() -> Unit = { id -> { put("attachments", org.json.JSONArray().put(JSONObject().put("id", id))) } }
        copies.apply("c", listOf(event(1, "created", "m1", more = file("f1")), event(2, "created", "m2", more = file("f2"))))
        assertTrue(copies.carries("f1"))

        copies.apply("c", listOf(event(3, "deleted", "m1")))
        assertEquals(setOf("f2"), left)
        assertFalse(copies.carries("f1"))

        copies.forget("c")
        assertEquals(emptySet<String>(), left)
    }

    @Test
    fun an_event_of_a_kind_not_known_still_counts() {
        copies.apply("c", listOf(JSONObject().put("seq", 7).put("kind", "something-new")))

        assertEquals(7L, copies.cursor("c"))
        assertEquals(emptyList<String>(), bodies())
        assertTrue(file.exists())
    }

    private fun row(seq: Long, body: String) =
        JSONObject().put("id", "m$seq").put("seq", seq).put("conversationId", "c").put("body", body)

    // Requirement: MSG-65
    @Test
    fun a_page_from_the_server_takes_away_what_it_no_longer_holds() {
        copies.page("c", listOf(row(1, "first"), row(2, "secretwordsone"), row(3, "third")), 3, null, false)

        copies.page("c", listOf(row(1, "first"), row(3, "third")), 3, null, false)

        assertEquals(listOf("first", "third"), bodies())
        assertFalse(onDisk("secretwordsone"))
    }

    // Requirement: MSG-65
    @Test
    fun a_newest_page_that_joins_nothing_held_drops_what_is_older_and_one_that_does_keeps_it() {
        copies.page("c", listOf(row(1, "first"), row(2, "second")), 2, null, false)

        copies.page("c", listOf(row(2, "second"), row(3, "third")), 3, null, true)
        assertEquals(listOf("first", "second", "third"), bodies())

        copies.page("c", listOf(row(80, "far later")), 80, null, true)
        assertEquals(listOf("far later"), bodies())
    }

    // Requirement: MSG-65
    @Test
    fun a_page_older_than_an_event_does_not_undo_it() {
        copies.begin("c", 1)
        copies.apply("c", listOf(event(2, "created", "m2", "came meanwhile")))

        copies.page("c", listOf(row(1, "first")), 1, null, false)

        assertEquals(listOf("first", "came meanwhile"), bodies())
    }

    @Test
    fun a_change_to_a_message_older_than_all_held_is_not_kept_alone() {
        copies.page("c", listOf(row(50, "fifty")), 50, null, true)

        copies.apply("c", listOf(event(51, "updated", "m3", "old one")))

        assertEquals(listOf("fifty"), bodies())
        assertEquals(51L, copies.cursor("c"))
    }
}
