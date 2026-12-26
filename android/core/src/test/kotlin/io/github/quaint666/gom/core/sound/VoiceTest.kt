package io.github.quaint666.gom.core.sound

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

private const val RATE = 100

/** Recording a voice message, over a microphone fed by hand: a second is 200 bytes here. */
class VoiceTest {
    private class Fake : Mic {
        var on = false
        var works = true
        var feed: (ByteArray, Int) -> Unit = { _, _ -> }
        var take: () -> Unit = {}

        override fun allowed() = true

        override fun start(heard: (ByteArray, Int) -> Unit, lost: () -> Unit): Boolean {
            feed = heard
            take = lost
            on = works
            return works
        }

        override fun stop() {
            on = false
        }

        fun say(seconds: Int) = feed(ByteArray(seconds * RATE * 2) { 7 }, seconds * RATE * 2)
    }

    @get:Rule val folder = TemporaryFolder()
    private val mic = Fake()

    private fun voice() = Voice(folder.root.resolve("voice"), RATE, 5).also { it.mic = mic }

    // Requirement: MSG-48
    @Test
    fun what_was_heard_becomes_a_wav_file() {
        val voice = voice()
        assertTrue(voice.start("u1", "c"))
        mic.say(2)

        val wav = checkNotNull(voice.take("u1", "c")).readBytes()

        assertFalse(mic.on)
        assertEquals(44 + 400, wav.size)
        assertEquals("RIFF", String(wav, 0, 4))
        assertEquals("WAVE", String(wav, 8, 4))
        assertArrayEquals(byteArrayOf(-112, 1, 0, 0), wav.copyOfRange(40, 44))
    }

    // Requirement: MSG-48
    @Test
    fun it_stops_at_the_most_and_says_so_once() {
        val voice = voice()
        voice.start("u1", "c")

        mic.say(7)

        assertFalse(mic.on)
        assertEquals(Clip(5, false), voice.clip("u1", "c"))
        assertTrue(voice.reachedMost("u1", "c"))
        assertFalse(voice.reachedMost("u1", "c"))
    }

    // Requirement: MED-35
    @Test
    fun a_call_ringing_stops_the_microphone_and_keeps_the_recording_also_after_the_app_ends() {
        val voice = voice()
        voice.start("u1", "c")
        mic.say(2)

        mic.take()

        assertFalse(mic.on)
        assertEquals(Clip(2, false), voice.clip("u1", "c"))
        assertEquals(Clip(2, false), voice().clip("u1", "c"))
    }

    // Requirement: MSG-48
    @Test
    fun opening_another_conversation_or_the_bin_throws_it_away() {
        val voice = voice()
        voice.start("u1", "c")
        mic.say(2)

        voice.openedAnother("u1", "d")

        assertFalse(mic.on)
        assertNull(voice.clip("u1", "c"))
        voice.start("u1", "d")
        mic.say(1)
        voice.bin("u1", "d")
        assertNull(voice.take("u1", "d"))
    }

    // Requirement: MSG-48
    @Test
    fun a_microphone_that_cannot_record_leaves_nothing() {
        mic.works = false
        val voice = voice()

        assertFalse(voice.start("u1", "c"))

        assertNull(voice.clip("u1", "c"))
    }
}
