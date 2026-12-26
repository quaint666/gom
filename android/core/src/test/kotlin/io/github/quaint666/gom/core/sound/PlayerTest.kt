package io.github.quaint666.gom.core.sound

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Gom's one player, over a speaker that only remembers what it was asked. */
class PlayerTest {
    private class Fake : Speaker {
        var on = false
        var speed = 0f
        var released = false
        var fits = true
        var end: () -> Unit = {}
        var interrupt: () -> Unit = {}
        override var position = 0
        override val length = 10_000

        override fun load(sound: ByteArray, ended: () -> Unit, interrupted: () -> Unit): Boolean {
            end = ended
            interrupt = interrupted
            return fits
        }

        override fun play(speed: Float): Boolean {
            on = true
            this.speed = speed
            return true
        }

        override fun pause() {
            on = false
        }

        override fun seek(ms: Int) {
            position = ms
        }

        override fun release() {
            on = false
            released = true
        }
    }

    private val speakers = mutableListOf<Fake>()
    private val player = Player().also { it.speaker = { Fake().also(speakers::add) } }

    private fun play(id: String) = player.toggle(id) { byteArrayOf(1) }

    // Requirement: MED-10
    @Test
    fun one_starting_stops_the_other() {
        play("a")
        play("b")

        assertTrue(speakers[0].released)
        assertTrue(speakers[1].on)
        assertEquals("b", player.now()?.id)
    }

    // Requirement: MED-10
    @Test
    fun a_sound_keeps_its_place_and_its_speed() {
        play("a")
        player.seek("a", 0.5f)
        player.faster("a")
        play("a")

        assertFalse(speakers[0].on)
        assertEquals(5_000, player.now()?.position)

        play("b")
        assertEquals(1f, speakers[1].speed)
        play("a")
        assertEquals(1.5f, speakers[2].speed)
        player.faster("a")
        player.faster("a")
        assertEquals(1f, speakers[2].speed)
    }

    // Requirement: MED-36
    @Test
    fun it_pauses_when_something_else_needs_the_sound() {
        play("a")

        speakers[0].interrupt()

        assertFalse(speakers[0].on)
        assertEquals(false, player.now()?.playing)
    }

    // Requirement: MED-10
    @Test
    fun at_its_end_it_is_ready_from_the_start() {
        play("a")
        speakers[0].position = 10_000

        speakers[0].end()

        assertEquals(Playing("a", false, 0, 10_000), player.now())
    }

    // Requirement: MED-10
    @Test
    fun one_that_cannot_be_fetched_or_played_says_so() {
        assertFalse(player.toggle("a") { null })
        player.speaker = { Fake().also { it.fits = false } }
        assertFalse(play("b"))
        assertNull(player.now())
    }
}
