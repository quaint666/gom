package io.github.quaint666.gom.core.contacts

import io.github.quaint666.gom.core.Server
import java.nio.file.Files
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** What Contacts asks of the server and how it orders what it shows. */
class ContactsApiTest {
    private val server = Server()
    private val folder = Files.createTempDirectory("contacts").toFile()
    private val api = ContactsApi(server.http(server.cookies(folder)))

    @After
    fun stop() {
        server.close()
        folder.deleteRecursively()
    }

    private fun named(vararg names: String, searching: Boolean = false, talked: Map<String, Long> = emptyMap()) =
        listing(names.toList(), searching, names.size, { it }, { talked[it] })

    // Requirement: CON-2
    @Test
    fun recent_is_the_five_talked_with_last_and_the_rest_go_under_their_letters() {
        val shown = named("Đào", "an", "Ân", "9 Lives", "Bình", "Cúc", talked = mapOf("an" to 1, "Bình" to 6, "Cúc" to 3, "Đào" to 4, "Ân" to 5, "9 Lives" to 2))

        assertEquals(listOf("Bình", "Ân", "Đào", "Cúc", "9 Lives"), shown.recent)
        assertEquals(listOf("A", "B", "C", "D", "#"), shown.letters.map { it.first })
        assertEquals(listOf("an", "Ân"), shown.letters.first().second)
    }

    // Requirement: CON-2
    @Test
    fun five_or_fewer_or_a_search_have_no_recent() {
        val talked = mapOf("a" to 1L, "b" to 2L, "c" to 3L, "d" to 4L, "e" to 5L, "f" to 6L)

        assertEquals(emptyList<String>(), named("a", "b", "c", "d", "e", talked = talked).recent)
        assertEquals(emptyList<String>(), named("a", "b", "c", "d", "e", "f", searching = true, talked = talked).recent)
    }

    // Requirement: FRD-1
    @Test
    fun an_at_typed_with_the_id_is_forgiven_and_a_refusal_is_passed_on() {
        server.route("POST /api/friends/requests", 200, """{"status":"pending"}""")
        server.route("POST /api/friends/requests", 404, """{"error":"user_not_found"}""")

        assertEquals(Asked.Done(friends = false), api.ask(" @hoa_le "))
        assertEquals("user_not_found", (api.ask("nobody") as Asked.Refused).failure.code)
        assertEquals("hoa_le", JSONObject(server.sent("POST /api/friends/requests").first()).getString("gomId"))
    }

    // Requirement: FRD-14
    @Test
    fun someone_whose_id_is_not_to_be_seen_is_blocked_by_their_account() {
        server.route("POST /api/blocks/by-id/u7", 204)

        assertNull(api.block(null, "u7"))

        assertEquals(1, server.sent("POST /api/blocks/by-id/u7").size)
    }

    // Requirement: RPT-4
    @Test
    fun also_block_is_sent_only_for_a_friend() {
        server.route("POST /api/reports", 204)

        api.report(ReportTarget("Hoa", canBlock = false, userId = "u7"), "", alsoBlock = true)
        api.report(ReportTarget("Hoa", canBlock = true, userId = "u7"), "rude", alsoBlock = true)

        val sent = server.sent("POST /api/reports").map(::JSONObject)
        assertEquals(false, sent[0].has("block"))
        assertEquals(false, sent[0].has("note"))
        assertEquals(true, sent[1].getBoolean("block"))
        assertEquals("rude", sent[1].getString("note"))
    }
}
