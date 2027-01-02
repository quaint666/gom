package io.github.quaint666.gom.core.notify

import io.github.quaint666.gom.core.Answer
import io.github.quaint666.gom.core.live.FakeTimers
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test

/** Turning this phone's notifications on and off, and what Settings shows of them. */
class PushSettingTest {
    private class Phone : PhoneNotices {
        override var available = true
        override var service = true
        var allowed = false
        var question = true
        var questions = 0
        var address: String? = "fid-1"
        var answers = true
        val levels = mutableListOf<String>()
        var forgotten = 0
        override fun allowed() = allowed
        override fun canAsk() = question
        override fun asked() { questions++ }
        override fun channelOff() = false
        override fun bubblesOff() = false
        override fun openBubbleSettings() = Unit
        override fun openSettings() = Unit
        override fun id() = address
        override fun register(done: (String?) -> Unit) { if (answers) done(address) }
        override fun unregister() { forgotten++ }
        override fun level(level: String) { levels.add(level) }
        override fun viewing(chat: String?) = Unit
        override fun shut(chats: Set<String>) = Unit
        override fun connected(list: String) = Unit
        override fun wipe() = Unit
    }

    private val phone = Phone()
    private val timers = FakeTimers()
    /** What was sent, as "METHOD path body". */
    private val sent = mutableListOf<String>()
    private var answer = Answer(204, "")
    private val setting = PushSetting(phone, timers) { method, path, body ->
        sent.add(listOfNotNull(method, path, body).joinToString(" "))
        answer
    }

    private val off = PushServer.Device(on = false, level = "words")

    // Requirement: NOT-1
    @Test
    fun a_phone_that_never_turned_them_on_shows_the_switch_off_and_sends_nothing() {
        assertEquals(PushCard.Switch(on = false, level = "words", blocked = false, channelOff = false), setting.card(off))
        assertEquals(emptyList<String>(), sent)
    }

    // Requirement: NOT-21
    @Test
    fun looking_puts_no_question_and_turning_on_is_what_asks() {
        setting.card(off)
        assertEquals(0, phone.questions)

        assertEquals(PushStep.ASK, setting.step())
    }

    // Requirement: NOT-15, NOT-21
    @Test
    fun blocked_by_android_and_not_set_up_there_is_no_switch() {
        phone.question = false

        assertEquals(PushCard.Blocked, setting.card(off))
        assertEquals(PushStep.DENIED, setting.step())
    }

    // Requirement: NOT-21
    @Test
    fun blocked_by_android_while_on_is_said_under_the_switch() {
        phone.question = false

        val card = setting.card(PushServer.Device(on = true, level = "name"))

        assertEquals(PushCard.Switch(on = true, level = "name", blocked = true, channelOff = false), card)
    }

    // Requirement: NOT-10
    @Test
    fun a_phone_with_no_push_service_is_told_so_and_offered_no_switch() {
        phone.service = false

        assertEquals(PushCard.Unavailable(noService = true), setting.card(off))
    }

    // Requirement: NOT-15
    @Test
    fun a_server_that_sends_no_push_leaves_no_switch() {
        answer = Answer(404, "")

        assertEquals(PushCard.Unavailable(noService = false), setting.card(setting.read()!!))
    }

    // Requirement: NOT-10
    @Test
    fun a_push_service_that_never_answers_is_given_up_on_after_20_seconds() {
        phone.answers = false
        val heard = mutableListOf<String?>()
        setting.registration { heard.add(it) }

        timers.pass(19_999)
        assertEquals(emptyList<String?>(), heard)
        timers.pass(1)

        assertEquals(listOf<String?>(null), heard)
    }

    // Requirement: NOT-1
    @Test
    fun turning_on_tells_the_server_the_address_and_the_level() {
        assertEquals(null, setting.save("fid-1", "name"))

        assertEquals("fid-1", JSONObject(sent.single().removePrefix("PUT /api/push/fcm ")).getString("token"))
        assertEquals("name", JSONObject(sent.single().removePrefix("PUT /api/push/fcm ")).getString("level"))
        assertEquals(listOf("name"), phone.levels)
    }

    // Requirement: CAL-11, CAL-12
    @Test
    fun registering_says_this_phone_takes_video_and_shows_a_shared_screen() {
        setting.save("fid-1", "name")

        val body = JSONObject(sent.single().removePrefix("PUT /api/push/fcm "))
        assertEquals(true, body.optBoolean("video"))
        assertEquals(true, body.optBoolean("screen"))
    }

    // Requirement: NOT-1
    @Test
    fun turning_off_that_the_server_did_not_take_keeps_the_address() {
        answer = Answer(0, "")

        assertEquals("network", setting.off()?.code)
        assertEquals(0, phone.forgotten)

        answer = Answer(204, "")
        assertEquals(null, setting.off())
        assertEquals(1, phone.forgotten)
    }

    // Requirement: NOT-1
    @Test
    fun the_chat_list_offers_them_only_where_they_can_work_and_are_not_on_and_again_when_a_registration_is_lost() {
        assertEquals(true, setting.offers(off))
        val on = PushServer.Device(on = true, level = "words")
        assertEquals(false, setting.offers(on))
        // The server says on and the phone holds no address any more.
        phone.address = null
        assertEquals(true, setting.offers(on))
        // Refused in Android, with no question left to put.
        phone.question = false
        assertEquals(false, setting.offers(off))
        phone.allowed = true
        assertEquals(true, setting.offers(off))
        phone.service = false
        assertEquals(false, setting.offers(off))
        assertEquals(false, setting.offers(PushServer.Off))
    }
}
