package io.github.quaint666.gom.core

import java.io.File
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

/** The app reads what each release still served sends (tests/contract/, which the server's tests keep true). */
class ContractTest {
    private val releases = File("../../tests/contract").listFiles()!!.filter { it.isDirectory }.sortedBy { it.name }

    private fun answers(release: String) = JSONObject(File("../../tests/contract/$release/answers.json").readText())

    private val frames = listOf("frame.ready", "frame.event", "frame.events", "frame.delivered", "frame.read", "frame.typing")

    /** The same answer with a field nobody knows yet in every object. */
    private fun widened(value: Any): Any = when (value) {
        is JSONObject -> JSONObject().also { wide ->
            for (key in value.keys()) wide.put(key, widened(value.get(key)))
            wide.put("notYetKnown", JSONObject().put("deeper", 1))
        }
        is JSONArray -> JSONArray().also { wide -> for (i in 0 until value.length()) wide.put(widened(value.get(i))) }
        else -> value
    }

    // Requirement: PLT-41
    @Test
    fun every_served_releases_answers_and_frames_are_read() {
        for (release in releases) {
            val answers = answers(release.name)
            assertNotNull(release.name, ClientFacts.parse(answers.getJSONObject("client").toString()))
            assertNotNull(release.name, Me.parse(answers.getJSONObject("me").toString()))
            for (name in frames) assertNotNull("${release.name} $name", Frame.parse(answers.getJSONObject(name).toString()))
        }
    }

    // Requirement: PLT-41
    @Test
    fun what_3_7_0_sends_is_read_as_it_says() {
        val answers = answers("3.7.0")

        val facts = ClientFacts.parse(answers.getJSONObject("client").toString())!!
        assertEquals("3.7.0", facts.release)
        assertEquals("0.0.0", facts.minApp)
        assertEquals("https://github.com/quaint666/gom", facts.source)
        assertEquals(4000L, facts.limits["messageChars"])
        assertEquals(false, facts.limits["encryption"])
        assertEquals("2026-12-24", facts.limits["termsVersion"])
        assertEquals(listOf(900L, 1800L, 3600L, 10800L, 21600L, 43200L, 86400L, 604800L), facts.limits["disappearChoices"])
        assertEquals(listOf("👍", "❤️", "😆", "😮", "😢", "😡"), facts.reactions)
        assertEquals("2026-12-24", facts.terms?.version)
        assertEquals("Trước khi dùng tiếp", facts.terms?.words?.get("vi")?.get("gateTitle"))

        val me = Me.parse(answers.getJSONObject("me").toString())!!
        assertEquals("vi", me.language)
        assertEquals("ngoc", me.palette)

        val event = Frame.parse(answers.getJSONObject("frame.event").toString()) as Frame.Event
        assertEquals("60d59315-8807-4195-ad97-05cbc5ea1753", event.conversation)
        assertEquals(1L, event.event.seq)
        assertEquals("created", event.event.kind)
        assertEquals("Chào Minh", event.event.message?.body)
        assertEquals("a2fc7ab2-deb0-4ae7-bb0b-36ac4d5b839b", event.event.message?.senderId)
        assertEquals("Minh", (Frame.parse(answers.getJSONObject("frame.typing").toString()) as Frame.Typing).name)
        assertEquals(1L, (Frame.parse(answers.getJSONObject("frame.read").toString()) as Frame.Read).seq)
    }

    // Requirement: PLT-41
    @Test
    fun a_field_it_does_not_know_changes_nothing() {
        for (release in releases) {
            val answers = answers(release.name)
            for (name in frames) {
                val sent = answers.getJSONObject(name)
                assertEquals("$name", Frame.parse(sent.toString()), Frame.parse(widened(sent).toString()))
            }
            val me = answers.getJSONObject("me")
            assertEquals(Me.parse(me.toString()), Me.parse(widened(me).toString()))
            val client = answers.getJSONObject("client")
            val plain = ClientFacts.parse(client.toString())!!
            val wide = ClientFacts.parse(widened(client).toString())!!
            assertEquals(plain, wide.copy(limits = wide.limits - "notYetKnown"))
        }
    }

    // Requirement: PLT-41
    @Test
    fun a_frame_it_does_not_know_is_passed_over() {
        assertNull(Frame.parse("""{"t":"poll","c":"c1"}"""))
        assertNull(Frame.parse("""{"c":"c1"}"""))
        assertNull(Frame.parse("""{"t":"read","c":"c1"}"""))
        assertNull(Frame.parse("not a frame"))
    }

    // Requirement: PLT-41
    @Test
    fun an_event_of_a_kind_it_does_not_know_still_counts() {
        // Its number is one of the chat's, so it must not look like a gap.
        val frame = Frame.parse("""{"t":"events","c":"c1","events":[{"seq":7,"kind":"voted","poll":{}},{"seq":8,"kind":"created","message":{"odd":1}}]}""")

        assertEquals(Frame.Events("c1", listOf(ChatEvent(7, "voted", null), ChatEvent(8, "created", null))), frame)
    }

    // Requirement: PLT-41
    @Test
    fun a_code_it_does_not_know_is_only_a_refusal() {
        val answer = Answer(409, """{"error":"poll_closed","until":"later"}""")

        assertEquals("poll_closed", answer.error)
        assertEquals(false, answer.appTooOld)
        assertNull(answer.endedByYou)
    }

    // Requirement: PLT-41
    @Test
    fun what_was_not_always_sent_may_be_missing() {
        val facts = ClientFacts.parse("""{"release":"3.7.0","limits":{}}""")

        assertEquals(ClientFacts("3.7.0", null, null, emptyMap(), emptyList(), null), facts)
        assertEquals(Me("u1", "m_a", "Minh"), Me.parse("""{"id":"u1","gomId":"m_a","displayName":"Minh"}"""))
    }
}
