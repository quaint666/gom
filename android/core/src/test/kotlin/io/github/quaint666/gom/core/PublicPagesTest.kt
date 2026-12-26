package io.github.quaint666.gom.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PublicPagesTest {
    private val gom = "https://gom.example"

    // Requirement: ACC-39, PLT-40
    @Test
    fun a_page_is_opened_in_the_persons_language() {
        assertEquals("https://gom.example/privacy?lang=en", publicPage(gom, "privacy", "en"))
    }

    // Requirement: ACC-39
    @Test
    fun a_pages_own_way_back_is_the_start_of_gom_and_nothing_else_is() {
        assertTrue(isGomStart(gom, "https://gom.example/"))
        assertTrue(isGomStart(gom, "https://gom.example"))
        for (other in listOf("https://gom.example/privacy", "https://other.example/", "http://gom.example/", "mailto:a@gom.example")) {
            assertFalse(other, isGomStart(gom, other))
        }
    }

    // Requirement: ACC-39
    @Test
    fun the_web_view_goes_only_to_the_public_pages_of_gom() {
        assertTrue(isPublicPage(gom, "https://gom.example/terms?lang=vi"))
        assertTrue(isPublicPage(gom, "https://gom.example/delete-account"))
        for (elsewhere in listOf("https://gom.example/", "https://gom.example/sign-in", "https://other.example/privacy",
            "http://gom.example/privacy", "https://gom.example@other.example/privacy", "mailto:a@gom.example", "not an address")) {
            assertFalse(elsewhere, isPublicPage(gom, elsewhere))
        }
    }
}
