package io.github.quaint666.gom.core.thread

import io.github.quaint666.gom.core.chats.Conversation
import io.github.quaint666.gom.core.chats.chat
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test

/** What this device says it has and has read, and what it knows of the others'. */
class ReceiptsTest {
    private val sent = mutableListOf<Pair<String, String>>()
    private var taken = true
    private val reporting = Reporting { path, body -> sent.add(path to body); taken }

    private fun listed(last: Long, delivered: Long) =
        reporting.listed(listOf(Conversation.of(chat("c") { put("lastSeq", last).put("deliveredSeq", delivered) })!!))

    // Requirement: DLV-10
    @Test
    fun what_has_reached_the_phone_is_said_once() {
        listed(3, delivered = 3)
        listed(5, delivered = 3)
        listed(5, delivered = 3)

        assertEquals(listOf("/api/conversations/c/delivered" to """{"seq":5}"""), sent)
    }

    // Requirement: DLV-10
    @Test
    fun a_reading_the_server_did_not_take_is_said_again() {
        taken = false
        reporting.read("c", 4)
        taken = true
        reporting.read("c", 4)
        reporting.read("c", 4)

        assertEquals(listOf("/api/conversations/c/read" to """{"seq":4}""", "/api/conversations/c/read" to """{"seq":4}"""), sent)
    }

    // Requirement: MSG-36
    @Test
    fun a_message_is_delivered_when_everyone_else_has_it() {
        val reads = Reads.parse("""{"enabled":true,"reads":[{"userId":"u2","seq":2}],"delivered":[{"userId":"u3","seq":1}]}""")!!
        assertEquals(true, reads.delivered(1, 2))
        assertEquals(false, reads.delivered(2, 2))

        val later = reads.take(JSONObject("""{"t":"delivered","c":"c","u":"u3","seq":2}"""))

        assertEquals(true, later.delivered(2, 2))
    }

    // Requirement: MSG-36
    @Test
    fun an_answer_that_was_on_its_way_does_not_undo_what_the_socket_said_meanwhile() {
        val heard = Reads().take(JSONObject("""{"t":"delivered","c":"c","u":"u2","seq":3}"""))

        val answer = Reads.parse("""{"enabled":true,"reads":[],"delivered":[{"userId":"u2","seq":1}]}""")!!

        assertEquals(true, answer.keeping(heard).delivered(3, 1))
    }
}
