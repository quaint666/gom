package io.github.quaint666.gom.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

// no requirement: what is held for UX-38 is one person's alone
class SeenTest {
    @Test
    fun what_a_page_showed_is_not_there_for_another_sign_in() {
        var session: String? = "s1"
        val seen = Seen { session }
        seen.pages["friends"] = "Hoa"
        assertEquals("Hoa", seen.pages["friends"])

        session = "s2"

        assertNull(seen.pages["friends"])
    }
}
