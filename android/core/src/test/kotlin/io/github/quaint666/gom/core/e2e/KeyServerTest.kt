package io.github.quaint666.gom.core.e2e

import io.github.quaint666.gom.core.Answer
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** The server's key API as the app reads and writes it. */
class KeyServerTest {
    private val sent = mutableListOf<String>()
    private var answer = Answer(204, "")
    private val server = HttpKeyServer { method, path, json -> sent.add("$method $path ${json.orEmpty()}"); answer }

    // no requirement: the shape of the server's answer (src/Gom.Web/Keys/ChatKeyEndpoints.cs)
    @Test
    fun a_chats_keys_are_read_as_the_server_writes_them() {
        answer = Answer(200, """{"suite":16,"number":3,"groupInfo":"Zw==","steps":[{"number":3,"commit":"Yw=="}],
            "welcome":{"number":2,"welcome":"dw=="},"people":[{"id":"u2","accountKey":"aw==","retiredKeys":[{"publicKey":"b2xk"}],
            "devices":[{"id":"d2","publicKey":"cA==","certificate":"cw==","live":true,"keyPackage":null}]}],"new":1}""")

        val chat = checkNotNull(server.read("c", 2))

        assertEquals("GET /api/keys/chats/c?after=2 ", sent.single())
        assertEquals(3L, chat.number)
        assertEquals("c", chat.steps.single().decodeToString())
        assertEquals(2L, chat.welcome?.number)
        val person = chat.people.single()
        assertEquals("aw==", person.accountKey)
        assertEquals(listOf("b2xk"), person.retiredKeys)
        assertEquals("d2", person.devices.single().id)
        assertNull(person.devices.single().keyPackage)
    }

    // no requirement: the shape of the server's request (src/Gom.Web/Keys/ChatKeyEndpoints.cs)
    @Test
    fun a_step_is_sent_with_only_what_it_has_and_a_taken_number_is_told() {
        answer = Answer(409, """{"error":"step_taken"}""")

        val told = server.step("c", 4, NewStep(16, null, "g".encodeToByteArray(), listOf("d1")))

        assertEquals(StepAnswer.LOST, told)
        val (method, path, body) = sent.single().split(' ', limit = 3)
        assertEquals("PUT /api/keys/chats/c/steps/4", "$method $path")
        assertEquals(setOf("suite", "groupInfo", "devices"), JSONObject(body).keys().asSequence().toSet())
    }
}
