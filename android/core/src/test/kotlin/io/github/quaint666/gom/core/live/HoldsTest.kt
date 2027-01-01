package io.github.quaint666.gom.core.live

import org.junit.Assert.assertEquals
import org.junit.Test

class HoldsTest {
    // no requirement: one connection for two windows is how it is built
    @Test
    fun it_starts_with_the_first_holder_and_stops_with_the_last() {
        var starts = 0
        var stops = 0
        val holds = Holds({ starts++ }, { stops++ })
        holds.enter()
        holds.enter()
        assertEquals(1, starts)
        holds.leave()
        assertEquals(0, stops)
        holds.leave()
        assertEquals(1, stops)
    }
}
