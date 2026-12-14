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

    @Test
    fun the_two_are_added_and_held_at_the_loudest() {
        val mic = samples(100, 30_000, -30_000)
        mixInto(mic, samples(-50, 10_000, -10_000), 6)
        assertEquals(listOf(50, 32_767, -32_768), mic.values())
    }

    @Test
    fun only_what_was_captured_is_added() {
        val mic = samples(1, 2, 3)
        mixInto(mic, samples(10, 20, 30), 2)
        assertEquals(listOf(11, 2, 3), mic.values())
    }
}
