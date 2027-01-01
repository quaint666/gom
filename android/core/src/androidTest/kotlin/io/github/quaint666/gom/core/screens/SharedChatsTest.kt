package io.github.quaint666.gom.core.screens

import io.github.quaint666.gom.core.Me
import org.junit.After
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

class SharedChatsTest {
    private val phone = Phone()

    @After
    fun stop() = phone.close()

    // no requirement: after a new sign-in the chats must not go on saying the old one ended
    @Test
    fun chats_whose_sign_in_ended_are_not_handed_to_the_next_window() {
        phone.cookies.put("__Host-gom", "s1")
        phone.server.route("GET /api/conversations", 401)
        val gom = phone.gom()
        val me = checkNotNull(Me.parse(ME))
        val first = gom.take(me)
        assertSame(first, gom.take(me))

        first.list.refresh()

        assertTrue(first.list.state.ended)
        assertNotSame(first, gom.take(me))
    }
}
