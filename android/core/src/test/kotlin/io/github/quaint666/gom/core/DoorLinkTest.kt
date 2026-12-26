package io.github.quaint666.gom.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class DoorLinkTest {
    private val gom = "https://gom.example"

    private fun of(address: String) = DoorLink.of(gom, address)

    // Requirement: ACC-38, INV-14
    @Test
    fun invite_and_reset_links_carry_their_secret_after_the_hash_or_in_an_old_path() {
        assertEquals(DoorLink.Join("tok-en_1"), of("https://gom.example/join/#tok-en_1"))
        assertEquals(DoorLink.Join("tok-en_1"), of("https://gom.example/join#tok-en_1"))
        assertEquals(DoorLink.Join("old"), of("https://gom.example/join/old"))
        assertEquals(DoorLink.Reset("t2"), of("https://gom.example/reset/#t2"))
    }

    // Requirement: ACC-38
    @Test
    fun a_friend_link_names_who_to_add() {
        assertEquals(DoorLink.Add("minh_tam"), of("https://gom.example/add/minh_tam"))
    }

    // Requirement: ACC-38
    @Test
    fun nothing_else_opens_a_screen() {
        for (address in listOf("https://other.example/join/#t", "http://gom.example/join/#t", "https://gom.example@other.example/join/#t",
            "https://gom.example/join/", "https://gom.example/add/", "https://gom.example/add/#x", "https://gom.example/privacy",
            "https://gom.example/join/#a/../b", "not an address")) {
            assertNull(address, of(address))
        }
    }
}
