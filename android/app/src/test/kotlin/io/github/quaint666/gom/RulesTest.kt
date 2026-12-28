package io.github.quaint666.gom

import io.github.quaint666.gom.core.SESSION_COOKIE
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class OriginsTest {
    private val gom = Origins("https://gom.example", alsoAllow = "team.login.example")

    // Requirement: PLT-7
    @Test fun the_bridge_answers_goms_own_top_frame_only_never_the_sign_in_host_loaded_inside() {
        assertTrue(gom.mayUseBridge("https://gom.example", mainFrame = true))
        assertTrue(gom.mayUseBridge("https://gom.example/", mainFrame = true))
        assertTrue(gom.loadsInside("https://team.login.example/"))
        assertFalse(gom.mayUseBridge("https://team.login.example", mainFrame = true))
        assertFalse(gom.mayUseBridge("https://gom.example", mainFrame = false))
        assertFalse(gom.mayUseBridge("null", mainFrame = true))
        assertFalse(Origins("").mayUseBridge("", mainFrame = true))
    }

    // Requirement: PLT-7
    @Test fun only_gom_over_https_is_gom() {
        assertTrue(gom.isGom("https://gom.example/c/abc"))
        assertTrue(gom.isGom("https://GOM.example/"))
        assertFalse(gom.isGom("http://gom.example/"))
        assertFalse(gom.isGom("https://gom.example.evil.example/"))
        assertFalse(gom.isGom("https://evil.example/?https://gom.example"))
        assertFalse(gom.isGom("https://gom.example:8443/"))
        assertFalse(gom.isGom("javascript:alert(1)"))
        assertFalse(gom.isGom("not a url"))
    }

    // Requirement: PLT-7
    @Test fun the_extra_host_loads_inside_but_is_not_gom() {
        assertTrue(gom.loadsInside("https://team.login.example/cdn-cgi/access/login"))
        assertFalse(gom.isGom("https://team.login.example/"))
        assertFalse(gom.loadsInside("http://team.login.example/"))
        assertFalse(gom.loadsInside("https://youtube.com/watch"))
        assertFalse(Origins("https://gom.example").loadsInside("https://team.login.example/"))
    }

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

    // Requirement: CAL-9
    @Test fun only_gom_s_own_pages_get_the_microphone_and_nothing_else() {
        val mic = listOf("android.webkit.resource.AUDIO_CAPTURE")
        assertTrue(gom.mayUseMicrophone("https://gom.example", mic))
        assertFalse(gom.mayUseMicrophone("https://team.login.example", mic))   // the sign-in in front: inside, but never the microphone
        assertFalse(gom.mayUseMicrophone("https://evil.example", mic))
        assertFalse(gom.mayUseMicrophone("http://gom.example", mic))
        assertFalse(gom.mayUseMicrophone("https://gom.example", listOf("android.webkit.resource.VIDEO_CAPTURE")))
        assertFalse(gom.mayUseMicrophone("https://gom.example", mic + "android.webkit.resource.VIDEO_CAPTURE"))
    }

    // Requirement: E2E-30
    @Test fun only_gom_s_own_pages_get_the_camera_and_only_video() {
        val camera = listOf("android.webkit.resource.VIDEO_CAPTURE")
        assertTrue(gom.mayUseCamera("https://gom.example", camera))
        assertFalse(gom.mayUseCamera("https://team.login.example", camera))
        assertFalse(gom.mayUseCamera("https://evil.example", camera))
        assertFalse(gom.mayUseCamera("http://gom.example", camera))
        assertFalse(gom.mayUseCamera("https://gom.example", listOf("android.webkit.resource.AUDIO_CAPTURE")))
        assertFalse(gom.mayUseCamera("https://gom.example", camera + "android.webkit.resource.AUDIO_CAPTURE"))
    }

    // Requirement: PLT-7
    @Test fun the_origin_and_pages_come_from_the_setting() {
        assertEquals("https://gom.example", gom.origin)
        assertEquals("https://gom.example:8443", Origins("https://Gom.Example:8443/x").origin)
        assertEquals("https://gom.example/c/abc", gom.page("/c/abc"))
        assertEquals("https://gom.example/", gom.page("//evil.example/x"))
        assertEquals("https://gom.example/", gom.page("https://evil.example/"))
        assertEquals("https://gom.example/", gom.page(null))
    }

    // Requirement: PLT-10
    @Test fun only_the_apps_own_share_address_on_gom_has_a_token() {
        val t = "6f1e2d3c-4b5a-4968-8776-655443322110"
        assertEquals(t, gom.shareToken("https://gom.example/app-share/$t"))
        assertEquals(t, gom.shareToken("https://gom.example/app-share/$t?x=1"))
        assertNull(gom.shareToken("https://team.login.example/app-share/$t"))   // the sign-in host is never answered
        assertNull(gom.shareToken("https://evil.example/app-share/$t"))
        assertNull(gom.shareToken("http://gom.example/app-share/$t"))
        assertNull(gom.shareToken("https://gom.example/app-share/"))
        assertNull(gom.shareToken("https://gom.example/app-share/../api/me"))
        assertNull(gom.shareToken("https://gom.example/app-share/$t/extra"))
        assertNull(gom.shareToken("https://gom.example/api/attachments/$t"))
    }

    // Requirement: PLT-7
    @Test fun no_address_or_plain_http_is_not_a_server() {
        assertFalse(Origins("").configured)
        assertFalse(Origins("http://gom.example").configured)
        assertFalse(Origins("").isGom("https://gom.example/"))
        assertTrue(gom.configured)
    }
}

class ProtocolTest {
    // no requirement: the messages between the page, the server and the app
    @Test fun the_pages_messages_are_read_and_nothing_else() {
        assertEquals(FromPage.Hello(1), FromPage.parse("""{"t":"hello","v":1}"""))
        assertEquals(FromPage.Hello(1, 5_000_000), FromPage.parse("""{"t":"hello","v":1,"images":5000000}"""))
        assertEquals(FromPage.Hello(1, 0), FromPage.parse("""{"t":"hello","v":1,"images":-3}"""))
        assertEquals(FromPage.Enable, FromPage.parse("""{"t":"enable"}"""))
        assertEquals(FromPage.Disable, FromPage.parse("""{"t":"disable"}"""))
        assertEquals(FromPage.ShareReady, FromPage.parse("""{"t":"share-ready"}"""))
        assertEquals(FromPage.ShareDone, FromPage.parse("""{"t":"share-done"}"""))
        assertEquals(FromPage.Clear("c-1"), FromPage.parse("""{"t":"clear","c":"c-1"}"""))
        assertNull(FromPage.parse("""{"t":"clear"}"""))
        assertEquals(FromPage.Clear("c-1", read = true), FromPage.parse("""{"t":"clear","c":"c-1","read":true}"""))
        assertNull(FromPage.parse("""{"t":"call"}"""))
        val chat = "6f1e2d3c-4b5a-4968-8776-655443322110"
        assertEquals(FromPage.Call(chat, "Minh", "/api/avatars/a.webp"), FromPage.parse("""{"t":"call","c":"$chat","name":"Minh","avatar":"/api/avatars/a.webp"}"""))
        assertEquals(FromPage.Call(chat, "Minh", null), FromPage.parse("""{"t":"call","c":"$chat","name":"Minh","avatar":null}"""))
        assertEquals(FromPage.Call(chat, "Minh", null), FromPage.parse("""{"t":"call","c":"$chat","name":"Minh","avatar":"https://elsewhere.example/a.webp"}"""))
        assertNull(FromPage.parse("""{"t":"call","c":"../x","name":"Minh"}"""))
        assertEquals(FromPage.Call(chat, "Minh", null, video = true), FromPage.parse("""{"t":"call","c":"$chat","name":"Minh","video":true}"""))
        assertNull(FromPage.parse("not json"))
        assertNull(FromPage.parse("[]"))
    }

    // no requirement: the look of the system bars
    @Test fun the_theme_carries_two_colours_and_a_bad_one_is_none() {
        assertEquals(FromPage.Theme(0xFF3F6B57.toInt(), 0xFF121513.toInt()), FromPage.parse("""{"t":"theme","bar":"#3F6B57","page":"rgb(18, 21, 19)"}"""))
        assertEquals(FromPage.Theme(null, null), FromPage.parse("""{"t":"theme","bar":"red","page":""}"""))
    }

    // no requirement: the messages between the page, the server and the app
    @Test fun the_apps_answers_are_as_the_page_expects() {
        val hello = JSONObject(ToPage.hello("1.0.0", push = true, permission = "granted", fid = "fid-1"))
        assertEquals("hello", hello.getString("t"))
        assertEquals(1, hello.getInt("v"))
        assertEquals("fid-1", hello.getString("fid"))
        assertTrue(hello.getBoolean("scan"))
        assertTrue(hello.getBoolean("push"))
        assertFalse(JSONObject(ToPage.hello("1.0.0", push = false, permission = "default", fid = null)).has("fid"))
        assertFalse(hello.has("calls"))   // a build that takes no calls says nothing of them, as an older app
        assertTrue(JSONObject(ToPage.hello("1.0.0", push = true, permission = "granted", fid = null, calls = true)).getBoolean("calls"))
        assertTrue(JSONObject(ToPage.hello("1.0.0", push = true, permission = "granted", fid = null, calls = true)).getBoolean("video"))
        assertTrue(JSONObject(ToPage.hello("1.0.0", push = true, permission = "granted", fid = null, calls = true)).getBoolean("screen"))
        assertFalse(JSONObject(ToPage.hello("1.0.0", push = true, permission = "granted", fid = null)).has("video"))
        assertFalse(JSONObject(ToPage.hello("1.0.0", push = true, permission = "granted", fid = null)).has("screen"))
        assertEquals("fid-2", JSONObject(ToPage.enabled("fid-2")).getString("fid"))
        assertEquals("fid", JSONObject(ToPage.fid("fid-3")).getString("t"))
        assertEquals("denied", JSONObject(ToPage.denied).getString("t"))
        assertEquals("failed", JSONObject(ToPage.failed).getString("t"))
    }
}

class ColorsTest {
    // no requirement: the look of the system bars
    @Test fun css_colours_are_read() {
        assertEquals(0xFF3F6B57.toInt(), Colors.parse("#3f6b57"))
        assertEquals(0xFFF7F5EF.toInt(), Colors.parse("rgba(247, 245, 239, 1)"))
        assertNull(Colors.parse("rgb(300, 0, 0)"))
        assertNull(Colors.parse("#abc"))
        assertNull(Colors.parse("light-dark(#fff, #000)"))
    }

    // no requirement: the look of the system bars
    @Test fun icons_go_dark_on_light_colours() {
        assertTrue(Colors.isLight(0xFFF7F5EF.toInt()))
        assertFalse(Colors.isLight(0xFF3F6B57.toInt()))
        assertFalse(Colors.isLight(0xFF121513.toInt()))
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

    // Requirement: PLT-7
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

    // no requirement: the released web-view app can seal nothing, so it offers no Reply where the server says so
    @Test
    fun aNotificationOfAnEncryptedChatOffersNoReply() {
        val notice = Notice.parse("""{"title":"Mẹ","body":"Tin nhắn mới","url":"/c/1","tag":"1","noReply":true}""")
        assertEquals(true, notice?.noReply)
    }

    // Requirement: NOT-9
    @Test fun ids_are_checked_before_they_go_into_an_address() {
        assertTrue(Push.isId("0f8fad5b-d9cb-469f-a165-70867728950e"))
        assertFalse(Push.isId("../../api"))
        assertFalse(Push.isId(""))
    }

    // Requirement: PLT-9
    @Test fun the_page_says_which_conversation_is_looked_at() {
        assertEquals(FromPage.Viewing(c), FromPage.parse("""{"t":"viewing","c":"$c"}"""))
        assertEquals(FromPage.Viewing(null), FromPage.parse("""{"t":"viewing","c":""}"""))
        assertEquals(FromPage.Viewing(null), FromPage.parse("""{"t":"viewing"}"""))
        assertEquals(FromPage.Viewing(null), FromPage.parse("""{"t":"viewing","c":"../x"}"""))
    }
}

class KeyboardImageTest {
    // Requirement: PLT-10
    @Test fun only_the_kinds_a_message_takes_go_to_the_page() {
        val gif = JSONObject(ToPage.image("image/gif", "GIF89a".toByteArray())!!)
        assertEquals("image", gif.getString("t"))
        assertEquals("image/gif", gif.getString("type"))
        assertEquals("GIF89a", String(java.util.Base64.getDecoder().decode(gif.getString("data"))))
        assertNull(ToPage.image("text/html", "<p>".toByteArray()))
        assertNull(ToPage.image("image/svg+xml", "<svg/>".toByteArray()))
    }

    // Requirement: PLT-28
    @Test fun a_picture_over_the_servers_limit_is_not_read_whole() {
        assertEquals(4, readAtMost(java.io.ByteArrayInputStream(ByteArray(4)), 4)!!.size)
        assertNull(readAtMost(java.io.ByteArrayInputStream(ByteArray(5)), 4))
        assertNull(readAtMost(java.io.ByteArrayInputStream(ByteArray(200_000)), 100_000))
        assertEquals(0, readAtMost(java.io.ByteArrayInputStream(ByteArray(0)), 0)!!.size)
    }
}

class DownloadTest {
    private val url = "https://gom.example/api/attachments/6f1e2d3c-4b5a-4968-8776-655443322110"

    // Requirement: PLT-33
    @Test fun a_download_keeps_the_name_the_server_gives() {
        assertEquals("báo cáo.pdf", downloadName("attachment; filename=\"b_o c_o.pdf\"; filename*=UTF-8''b%C3%A1o%20c%C3%A1o.pdf", url))
        assertEquals("a+b.txt", downloadName("attachment; filename=a+b.txt; filename*=UTF-8''a+b.txt", url))
        assertEquals("bao cao.pdf", downloadName("attachment; filename=\"bao cao.pdf\"", url))
        assertEquals("report.pdf", downloadName("attachment; filename=report.pdf", url))
    }

    // Requirement: PLT-33
    @Test fun a_download_s_name_is_never_a_path() {
        assertEquals("passwd", downloadName("attachment; filename*=UTF-8''..%2F..%2Fetc%2Fpasswd", url))
        assertEquals("x_.txt", downloadName("attachment; filename=\"..\\x?.txt\"", url))
        assertEquals("6f1e2d3c-4b5a-4968-8776-655443322110", downloadName("attachment; filename=\"..\"", url))
        assertEquals("6f1e2d3c-4b5a-4968-8776-655443322110", downloadName(null, "$url?x=1"))
    }

    // Requirement: PLT-33
    @Test fun a_download_s_kind_follows_its_name() {
        val table = { e: String -> if (e == "pdf") "application/pdf" else null }
        assertEquals("application/pdf", downloadType("A.PDF", "application/octet-stream", table))
        assertEquals("application/octet-stream", downloadType("a.xyz", "application/octet-stream", table))
        assertEquals("text/plain", downloadType("pdf", "text/plain", table))
    }
}

class SessionTest {
    // no requirement: how the app reads which sign-in it holds is nobody's requirement
    @Test fun the_session_is_read_from_the_cookies_under_the_server_s_name() {
        val server = java.io.File("../../src/Gom.Web/Auth/SessionCookie.cs").readText()
        assertTrue("Name = \"$SESSION_COOKIE\"" in server)
        assertEquals("abc=", sessionOf("x=1; __Host-gom=abc=; __Host-gom_device=d"))
        assertNull(sessionOf("__Host-gom_device=d"))
        assertNull(sessionOf(null))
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

class LaunchTest {
    // no requirement: which intents load a page is the app's own matter
    @Test fun the_launcher_icon_leaves_the_open_page_alone() {
        assertFalse(loadsAgain(share = false, address = null))
        assertTrue(loadsAgain(share = true, address = null))
        assertTrue(loadsAgain(share = false, address = "https://gom.example/c/1"))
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
