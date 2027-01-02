package io.github.quaint666.gom.core

import io.github.quaint666.gom.shared.ViWords
import org.junit.Assert.assertEquals
import org.junit.Test

/** What the app says for the server's codes, beside what the pages say (`Scripts/text.ts`). */
class FailureTest {
    private val errors = ViWords.errors

    private fun said(code: String) = ViWords.say(Failure(code), mapOf("nameChars" to 60L, "attachments" to 10L))

    // Requirement: UX-17
    @Test
    fun a_refusal_of_a_thread_or_of_a_change_to_a_message_is_said_with_its_reason() {
        assertEquals(errors.threadClosed, said("thread_closed"))
        assertEquals(errors.tooManyThreads, said("too_many_threads"))
        assertEquals(errors.threadName(60), said("invalid_name"))
        assertEquals(errors.threadRoot, said("invalid_root"))
        assertEquals(errors.notOnAThread, said("not_on_a_thread"))
        assertEquals(errors.notEditable, said("not_editable"))
        assertEquals(errors.notYourMessage, said("not_your_message"))
        assertEquals(errors.revisionTaken, said("revision_taken"))
        assertEquals(errors.invalidReaction, said("invalid_reaction"))
        assertEquals(errors.tooManyAttachments(10), said("too_many_attachments"))
        assertEquals(errors.invalidAttachment, said("invalid_attachment"))
    }
}
