package io.github.quaint666.gom.core.share

import io.github.quaint666.gom.core.chats.Conversation
import io.github.quaint666.gom.core.chats.chat
import io.github.quaint666.gom.core.chats.find
import org.json.JSONArray
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ChatFaceTest {
    private fun of(id: String, name: String, picture: String? = null) = checkNotNull(Conversation.of(chat(id, name, "group") {
        if (picture != null) put("avatar", picture)
        put("threads", JSONArray(listOf("t-$id")))
    }))

    private fun face(chat: Conversation) = faceOf(chat, "ngoc", dark = false, black = false, lift = 0)

    // Requirement: NOT-27
    @Test
    fun a_chats_face_is_its_picture_and_its_name() {
        val face = face(of("g", "Nhà", "p1"))

        assertEquals("p1" to "Nhà", face.picture to face.name)
    }

    // Requirement: NOT-27
    @Test
    fun a_threads_face_is_its_groups() {
        val chats = listOf(of("g", "Nhà", "p1"))

        assertEquals(face(chats[0]), face(checkNotNull(chats.find("t-g"))))
    }

    // Requirement: NOT-27
    @Test
    fun chats_without_pictures_are_told_apart_by_their_names_colour() {
        assertNotEquals(face(of("a", "An")).fill, face(of("b", "Bình")).fill)
    }

    // Requirement: NOT-27
    @Test
    fun each_shortcut_has_its_chats_face() {
        val chats = listOf(of("g", "Nhà", "p1"))

        val shortcut = shortcutsOf(chats, emptyList(), face = ::face) { it.title.orEmpty() }.single()

        assertEquals("p1", shortcut.face?.picture)
    }

    // Requirement: NOT-27
    @Test
    fun a_new_picture_is_drawn_for_a_shortcut_that_is_already_there() {
        val old = face(of("g", "Nhà", "p1"))
        val held = ChatShortcut("g", "Nhà", share = true, face = old)

        assertNull(ensured(held, "g", "Nhà", old))
        assertEquals(held.copy(face = old.copy(picture = "p2")), ensured(held, "g", "Nhà", old.copy(picture = "p2")))
    }
}
