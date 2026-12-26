package io.github.quaint666.gom.core.notify

import io.github.quaint666.gom.core.Answer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** What a notification opens, and whether it offers Reply. */
class TappedTest {
    private val chat = "0198c0de-0000-7000-8000-000000000001"

    private fun list(hidden: Boolean) = Answer(200, """[{"id":"$chat","wordsHidden":$hidden}]""")

    // Requirement: NOT-23, NOT-9
    @Test
    fun a_tap_opens_the_chat_named_and_anything_else_opens_chats() {
        assertEquals(chat, tappedChat("/c/$chat"))
        assertEquals(null, tappedChat("/friends"))
        assertEquals(null, tappedChat("/c/../settings"))
    }

    // Requirement: PLT-55
    @Test
    fun a_notification_posted_before_the_update_still_opens_what_it_names() {
        val gom = "https://gom.example"
        assertEquals("/c/$chat", tappedPath(gom, null, "$gom/c/$chat"))
        assertEquals("/friends", tappedPath(gom, null, "$gom/friends"))
        assertEquals("/", tappedPath(gom, null, gom))
        // The native app's own notification brings the path with it.
        assertEquals("/c/$chat", tappedPath(gom, "/c/$chat", "$gom/c/$chat"))
    }

    // Requirement: PLT-55
    @Test
    fun an_invite_link_and_another_sites_address_are_no_tap() {
        val gom = "https://gom.example"
        assertEquals(null, tappedPath(gom, null, "$gom/join/#abc"))
        assertEquals(null, tappedPath(gom, null, "$gom/join/abc"))
        assertEquals(null, tappedPath(gom, null, "https://elsewhere.example/c/$chat"))
        assertEquals(null, tappedPath(gom, null, null))
    }

    // Requirement: PLT-54
    @Test
    fun the_level_of_a_phone_that_had_notifications_on_is_the_servers() {
        assertEquals(PushServer.Device(true, "name"), pushServer(Answer(200, """{"subscribed":true,"level":"name"}""")))
        assertEquals(null, pushServer(Answer(0, "")))
        assertEquals(null, pushServer(Answer(200, "<html>")))
    }

    // Requirement: NOT-23
    @Test
    fun a_friend_request_a_join_request_and_a_contact_message_each_name_their_screen() {
        assertEquals(TappedPage.FRIEND_REQUESTS, tappedPage("/friends"))
        assertEquals(TappedPage.JOIN_REQUESTS, tappedPage("/settings/requests"))
        assertEquals(TappedPage.CONTACT_MESSAGES, tappedPage("/settings/contact"))
        assertEquals(null, tappedPage("/settings"))
        assertEquals(null, tappedPage("/"))
    }

    // Requirement: NOT-25
    @Test
    fun reply_is_offered_only_where_the_words_are_shown() {
        assertTrue(mayReply("words", chat, list(hidden = false)))
        assertFalse(mayReply("words", chat, list(hidden = true)))
        assertFalse(mayReply("name", chat, list(hidden = false)))
        assertFalse(mayReply("nothing", chat, list(hidden = false)))
        // With no answer whether the words are hidden is not known.
        assertFalse(mayReply("words", chat, Answer(0, "")))
    }
}
