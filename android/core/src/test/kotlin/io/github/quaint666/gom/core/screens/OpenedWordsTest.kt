package io.github.quaint666.gom.core.screens

import io.github.quaint666.gom.core.e2e.Envelope64
import io.github.quaint666.gom.core.thread.ThreadMessage
import io.github.quaint666.gom.core.groups.Member
import io.github.quaint666.gom.core.e2e.FileKind
import io.github.quaint666.gom.core.e2e.FileRef
import io.github.quaint666.gom.core.e2e.SealedPart
import io.github.quaint666.gom.core.thread.Attached
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** A phone that opens nothing: every sealed message here is one it cannot open. */
private fun words() = OpenedWords(null, "me", "c")

private fun sealed(n: Int) = ThreadMessage("m$n", n.toLong(), "k$n", "u2", "Lan", "", 0, envelope = Envelope64(0, "d", "AA==", "AA==", null, 0))

private val TWO = listOf(sealed(1), sealed(2))

private fun OpenedWords.rows() = draw(TWO, "cannot", 100).orEmpty().map { it.id }

class OpenedWordsTest {
    // Requirement: UX-22
    @Test
    fun what_did_not_open_stays_on_screen_while_it_is_tried_again() {
        val words = words()
        words.open(TWO, group = false)

        words.again()

        assertEquals(listOf("m1", "m2"), words.rows())
    }

    // Requirement: UX-22
    @Test
    fun a_chat_opened_again_draws_what_did_not_open_at_once() {
        val shut = mutableSetOf<Locked>()
        OpenedWords(null, "me", "c", shut = shut).open(TWO, group = false)

        val again = OpenedWords(null, "me", "c", shut = shut)

        assertEquals(listOf("m1", "m2"), again.rows())
    }

    // Requirement: UX-22
    @Test
    fun a_groups_readers_are_not_drawn_before_its_members_are_here() {
        assertNull(seenReaders(listOf("u2"), emptyList(), peerId = null, peerName = null, peerAvatar = null, group = true))
        assertEquals(listOf("Lan" to null),
            seenReaders(listOf("u2"), listOf(Member("u2", "Lan", null, false, "member", false, null, "none")), null, null, null, group = true)?.map { it.first to it.second })
    }

    // Requirement: E2E-77
    @Test
    fun a_sealed_video_is_drawn_in_its_message_not_as_a_file() {
        val video = Attached("video", "clip.mp4", "m1",
            sealed = FileRef("m1", SealedPart("", "", 1), FileKind.Video, "clip.mp4"))

        assertEquals(true to false, video.drawn() to video.carded())
    }
}
