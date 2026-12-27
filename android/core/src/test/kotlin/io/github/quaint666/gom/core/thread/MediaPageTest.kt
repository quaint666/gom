package io.github.quaint666.gom.core.thread

import org.junit.Assert.assertEquals
import org.junit.Test

class MediaPageTest {
    private val page = """{"items":[{"attachment":{"id":"a1","kind":"image","name":null,"sealed":true},"messageId":"m1","seq":4,
        "createdAt":"2026-12-27T10:00:00Z","sender":{"id":"u2","displayName":"Hoa"},"body":""}],"hasMore":false,
        "messages":[{"id":"m1","clientId":"c1","sealed":{"keyNumber":2,"device":"d","ciphertext":"Y2lwaGVy","signature":"c2ln",
        "replyTo":null,"revision":0}}]}"""

    // Requirement: MED-20
    @Test
    fun an_encrypted_messages_picture_keeps_what_opens_it() {
        val message = MediaPage.parse(page)!!.items.single().message

        assertEquals(true, message.sealed)
        assertEquals("c1", message.clientId)
        assertEquals(2L, message.envelope?.keyNumber)
        assertEquals("Y2lwaGVy", message.envelope?.ciphertext)
    }
}
