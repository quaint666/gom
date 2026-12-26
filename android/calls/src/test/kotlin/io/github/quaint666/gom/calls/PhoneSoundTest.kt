package io.github.quaint666.gom.calls

import java.nio.ByteBuffer
import java.nio.ByteOrder
import org.junit.Assert.assertEquals
import org.junit.Test

/** The phone's sound added to the microphone's (section 2f), sample by sample. */
class PhoneSoundTest {
    private fun samples(vararg values: Int): ByteBuffer = ByteBuffer.allocateDirect(values.size * 2).order(ByteOrder.LITTLE_ENDIAN)
        .also { for (v in values) it.putShort(v.toShort()) }

    private fun ByteBuffer.values(): List<Int> = (0 until capacity() / 2).map { duplicate().order(ByteOrder.LITTLE_ENDIAN).getShort(it * 2).toInt() }

    // no requirement: how captured sound is mixed
    @Test
    fun the_two_are_added_and_held_at_the_loudest() {
        val mic = samples(100, 30_000, -30_000)
        mixInto(mic, samples(-50, 10_000, -10_000), 6)
        assertEquals(listOf(50, 32_767, -32_768), mic.values())
    }

    // no requirement: how captured sound is mixed
    @Test
    fun only_what_was_captured_is_added() {
        val mic = samples(1, 2, 3)
        mixInto(mic, samples(10, 20, 30), 2)
        assertEquals(listOf(11, 2, 3), mic.values())
    }

    private class Capture(var alive: Boolean = true) : Heard {
        var closed = false
        override fun mixInto(mic: ByteBuffer, bytes: Int) = alive
        override fun close() { closed = true }
    }

    // no requirement: how captured sound is mixed
    @Test
    fun a_capture_that_dies_is_made_again_a_second_later() {
        var now = 0L
        val made = mutableListOf<Capture>()
        val mix = SoundMix { now }
        mix.share { _, _ -> Capture().also { made += it } }
        fun buffer() = mix.add(samples(0), 2, 48_000, 1)
        buffer()
        buffer()
        assertEquals(1, made.size)
        made[0].alive = false
        buffer()
        assertEquals(true, made[0].closed)
        now = 999
        buffer()
        assertEquals(1, made.size)
        now = 1_000
        buffer()
        assertEquals(2, made.size)
    }

    // Requirement: CAL-23
    @Test
    fun nothing_is_captured_once_the_share_stops() {
        var made = 0
        val mix = SoundMix { 0 }
        mix.share { _, _ -> made++; Capture() }
        mix.stop()
        mix.add(samples(0), 2, 48_000, 1)
        assertEquals(0, made)
    }
}
