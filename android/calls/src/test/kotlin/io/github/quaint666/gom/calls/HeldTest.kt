package io.github.quaint666.gom.calls

import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The connection a call holds, with strings standing in for WebRTC's: what is disposed, and what may still be read. */
class HeldTest {
    private val disposed = mutableListOf<String>()
    private val held = Held<String> { disposed += it }.apply { start("first") }

    // no requirement: a disposed connection must never be read again, which would crash the app
    @Test
    fun once_hung_up_nothing_is_read() {
        assertTrue(held.holds("first"))
        held.close()
        assertFalse(held.holds("first"))
        assertNull(held.now)
        assertEquals(listOf("first"), disposed)
    }

    // no requirement: nothing is made from a factory already disposed
    @Test
    fun once_hung_up_no_new_connection_is_made() = runTest {
        held.close()
        var made = 0
        assertNull(held.renew({ made++; "second" }) { "sdp" })
        assertEquals(0, made)
    }

    // no requirement: the replaced connection is let go of, also when the call ends while the new one is tried
    @Test
    fun hung_up_while_a_new_one_is_tried_both_go_once() = runTest {
        assertEquals("", held.renew({ "second" }) { held.close(); "" })
        assertEquals(listOf("second", "first"), disposed)
        assertFalse(held.holds("second"))
    }

    // no requirement: the old one stays until the new one gave something
    @Test
    fun a_new_one_replaces_the_old() = runTest {
        assertEquals("sdp", held.renew({ "second" }) { assertEquals(emptyList<String>(), disposed); "sdp" })
        assertEquals(listOf("first"), disposed)
        assertTrue(held.holds("second"))
        assertFalse(held.holds("first"))
    }
}
