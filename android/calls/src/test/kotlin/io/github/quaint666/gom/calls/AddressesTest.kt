package io.github.quaint666.gom.calls

import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Test

class AddressesTest {
    private val none = "v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n"
    private val some = none + "a=candidate:1 1 udp 2113937151 192.0.2.1 5000 typ host\r\n"

    // Requirement: CAL-10
    @Test fun one_with_addresses_is_taken_as_soon_as_it_is_made() = runTest {
        var made = 0
        assertEquals(some, withAddresses(3, 200, first = { none }, again = { made++; some }))
        assertEquals(1, made)
    }

    // Requirement: CAL-10
    @Test fun none_is_given_when_no_try_has_addresses() = runTest {
        var made = 0
        assertEquals("", withAddresses(3, 200, first = { none }, again = { made++; none }))
        assertEquals(2, made)   // three tries in all
        assertEquals("", withAddresses(3, 200, first = { none }, again = { null }))
    }
}
