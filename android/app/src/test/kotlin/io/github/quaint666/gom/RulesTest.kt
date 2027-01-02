package io.github.quaint666.gom

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ProviderTest {
    // Requirement: SEC-12
    @Test fun a_share_is_read_only_through_another_app_s_provider() {
        val app = "io.example.gom"
        assertTrue(mayShare("content", "com.android.providers.media.documents", app))
        assertTrue(mayShare("content", "io.example.gomother.files", app))   // another app whose name only starts alike
        assertFalse(mayShare("file", null, app))                             // a path: it could point into Gom's own files
        assertFalse(mayShare("file", "", app))
        assertFalse(mayShare("android.resource", app, app))
        assertFalse(mayShare(null, null, app))
        assertFalse(mayShare("content", null, app))
        assertFalse(mayShare("content", app, app))
        assertFalse(mayShare("content", "$app.firebaseinitprovider", app))   // Gom's own providers
        assertFalse(mayShare("content", "10@$app.androidx-startup", app))    // the same, named with a user
    }
}

class PushTest {
    private val c = "0b5c3a52-1111-4a2b-9c3d-123456789abc"
    private val m = "9f1e2d3c-2222-4b5a-8c7d-abcdef012345"

    // Requirement: THR-20
    @Test
    fun the_words_for_talk_in_a_room_ask_for_no_sound_and_others_do_not() {
        fun words(more: String) = Notice.parse("""{"title":"Family","body":"Lan is talking in Kitchen","url":"/c/$c","tag":"$c"$more}""")!!

        assertEquals(true, words(""","quiet":true""").quiet)
        assertEquals(false, words("").quiet)
    }

    // Requirement: NOT-11
    @Test fun messages_recalls_and_owner_notices_are_read_with_their_word_address() {
        assertEquals("/api/push/notice?c=$c&m=$m", Push.parse(mapOf("t" to "message", "c" to c, "m" to m))!!.noticePath)
        assertEquals(Push.Recall(c, m), Push.parse(mapOf("t" to "recall", "c" to c, "m" to m)))
        assertEquals(Push.Read(c, 7), Push.parse(mapOf("t" to "read", "c" to c, "s" to "7")))
        assertNull(Push.parse(mapOf("t" to "read", "c" to c, "s" to "x")))
        assertEquals(Push.Message(c, m, keep = true), Push.parse(mapOf("t" to "message", "c" to c, "m" to m, "keep" to "1")))
        assertEquals("/api/push/notice?owner=join", Push.parse(mapOf("t" to "owner", "kind" to "join"))!!.noticePath)
    }

    // Requirement: NOT-11
    @Test fun friend_requests_and_their_acceptance_are_read_with_their_word_address() {
        assertEquals(Push.Friend("request"), Push.parse(mapOf("t" to "friend", "kind" to "request")))
        assertEquals("/api/push/notice?friend=request", Push.parse(mapOf("t" to "friend", "kind" to "request"))!!.noticePath)
        assertEquals("/api/push/notice?friend=accepted", Push.parse(mapOf("t" to "friend", "kind" to "accepted"))!!.noticePath)
    }

    // Requirement: NOT-11
    @Test fun word_about_the_account_asks_for_words_only_for_a_new_sign_in() {
        val data = mapOf("t" to "account", "kind" to "sign_in", "n" to m, "at" to "2026-12-24T07:05:00.0000000+00:00")
        assertEquals(Push.Account("sign_in", m, "2026-12-24T07:05:00.0000000+00:00"), Push.parse(data))
        assertEquals("/api/push/notice?account=$m", Push.parse(data)!!.noticePath)
        assertEquals("", Push.parse(data + ("kind" to "password_reset"))!!.noticePath)
        assertNull(Push.parse(data + ("kind" to "other")))
        assertNull(Push.parse(data + ("n" to "$m&owner=join")))
    }

    // Requirement: E2E-27
    @Test fun news_of_encryption_keys_is_taken_and_worded_by_the_app() {
        for (kind in listOf("encryption_device", "keys_replaced", "recovery_key_changed")) {
            val push = Push.parse(mapOf("t" to "account", "kind" to kind, "n" to m, "at" to ""))
            assertEquals(Push.Account(kind, m, ""), push)
            assertEquals("", push!!.noticePath)
        }
    }

    // Requirement: ACC-25
    @Test fun a_notice_about_the_account_says_its_time_in_the_phones_zone() {
        val body = timed("New sign-in", "2026-12-24T07:05:00.0000000+00:00", java.time.ZoneId.of("Asia/Ho_Chi_Minh"), java.util.Locale.US)
        assertTrue(body, body.startsWith("New sign-in, Dec 24, 2026"))
        assertTrue(body, body.contains("2:05"))
        assertEquals("New sign-in", timed("New sign-in", "", java.time.ZoneId.of("UTC"), java.util.Locale.US))
    }

    // no requirement: the messages between the page, the server and the app
    @Test fun calls_unknown_kinds_and_ids_that_are_not_ids_are_ignored() {
        assertNull(Push.parse(mapOf("t" to "call", "id" to c)))
        assertNull(Push.parse(mapOf("t" to "owner", "kind" to "other")))
        assertNull(Push.parse(mapOf("t" to "friend", "kind" to "request&owner=join")))
        assertNull(Push.parse(mapOf("t" to "friend")))
        assertNull(Push.parse(mapOf("t" to "message", "c" to "$c&owner=join", "m" to m)))
        assertNull(Push.parse(mapOf("t" to "message", "c" to c)))
        assertNull(Push.parse(emptyMap()))
    }

    // no requirement: a notification opens only a path on Gom
    @Test fun a_notice_needs_every_part_and_a_path_on_gom() {
        assertEquals(Notice("Mẹ", "chào", "/c/$c", c), Notice.parse("""{"title":"Mẹ","body":"chào","url":"/c/$c","tag":"$c"}"""))
        assertNull(Notice.parse("""{"title":"Mẹ","body":"chào","url":"https://evil.example/","tag":"$c"}"""))
        assertNull(Notice.parse("""{"title":"","body":"chào","url":"/","tag":"x"}"""))
        assertNull(Notice.parse("""<html>login</html>"""))
        // A message adds who said it, what, and its number; the level that names nobody leaves the first two out (null, not "null").
        assertEquals(Notice("Nhóm", "Mẹ: chào", "/c/$c", c, "Mẹ", "chào", 42L),
            Notice.parse("""{"title":"Nhóm","body":"Mẹ: chào","url":"/c/$c","tag":"$c","sender":"Mẹ","text":"chào","seq":42}"""))
        assertEquals(Notice("Gom", "Tin nhắn mới", "/c/$c", c, null, null, 7L),
            Notice.parse("""{"title":"Gom","body":"Tin nhắn mới","url":"/c/$c","tag":"$c","sender":null,"text":null,"seq":7}"""))
    }

    // no requirement: the server can say a notification offers no Reply, and the app reads it
    @Test
    fun aNotificationOfAnEncryptedChatOffersNoReply() {
        val notice = Notice.parse("""{"title":"Mẹ","body":"Tin nhắn mới","url":"/c/1","tag":"1","noReply":true}""")
        assertEquals(true, notice?.noReply)
    }

    // Requirement: NOT-17
    @Test
    fun a_groups_threads_are_closed_with_it_once_none_the_person_follows_is_unread() {
        val list = """[{"id":"a","unread":0,"threads":["t1"],"threadUnread":0},{"id":"b","unread":0,"threads":["t2"],"threadUnread":2},
            {"id":"c","unread":1},{"id":"d","unread":0}]"""

        assertEquals(listOf("a", "t1", "b", "d"), readChats(list))
        assertEquals(emptyList<String>(), readChats("not the list"))
    }

    // Requirement: NOT-9
    @Test fun ids_are_checked_before_they_go_into_an_address() {
        assertTrue(Push.isId("0f8fad5b-d9cb-469f-a165-70867728950e"))
        assertFalse(Push.isId("../../api"))
        assertFalse(Push.isId(""))
    }
}

class NoticeLinesTest {
    // Requirement: NOT-5
    @Test fun a_message_taken_back_has_its_own_line_replaced() {
        val lines = listOf("cũ", "một", "trả lời", "hai")
        assertEquals(listOf("cũ", "đã thu hồi", "trả lời", "hai"), withReplaced(lines, listOf("m1", "", "m2"), "m1") { "đã thu hồi" })
        assertNull(withReplaced(lines, listOf("m1", "", "m2"), "m9") { "đã thu hồi" })
        assertNull(withReplaced(listOf("hai"), listOf("m1", "m2"), "m1") { "đã thu hồi" })
    }

    // no requirement: which line is which message is the app's own bookkeeping
    @Test fun the_ids_stay_in_step_with_the_lines_kept() {
        assertEquals(listOf("a"), lineIds(emptyList(), 0, "a"))
        assertEquals(listOf("", "a", "b"), lineIds(listOf("a"), 2, "b"))
        assertEquals(listOf("b", "c"), lineIds(listOf("a", "b"), 1, "c"))
    }
}

class FailedReplyTest {
    // no requirement: no line says what becomes of a reply that could not be sent
    @Test fun the_typed_words_stay_in_the_notification() {
        val lines = mutableListOf<String>()
        var restored = 0
        afterFailedReply("on my way", "not sent", { lines += it; true }) { restored++ }
        assertEquals(listOf("on my way (not sent)"), lines)
        assertEquals(0, restored)
        afterFailedReply("on my way", "not sent", { false }) { restored++ }
        assertEquals(1, restored)
    }
}

class NoticeExpiryParseTest {
    // Requirement: NOT-20
    @Test fun the_time_a_disappearing_message_has_left_comes_with_its_words() {
        val json = """{"title":"Lan","body":"chào","url":"/c/1","tag":"1","expiresIn":900}"""
        assertEquals(900L, Notice.parse(json)!!.expiresIn)
        assertNull(Notice.parse("""{"title":"Lan","body":"chào","url":"/c/1","tag":"1","expiresIn":null}""")!!.expiresIn)
    }
}
