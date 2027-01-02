package io.github.quaint666.gom

import android.app.Activity
import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.ShortcutInfo
import android.content.pm.ShortcutManager
import android.os.ParcelFileDescriptor
import androidx.core.app.NotificationCompat
import androidx.core.graphics.drawable.IconCompat
import androidx.test.platform.app.InstrumentationRegistry
import io.github.quaint666.gom.core.Answer
import java.util.UUID
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/** What Android holds of a bubbled chat's notification, as the app posts, reads and replaces it. */
class BubbledNoticesTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val context = instrumentation.targetContext
    private val manager = context.getSystemService(NotificationManager::class.java)
    private val chat = UUID.randomUUID().toString()
    private var seq = 0L
    private var takenBack = false

    private val host = object : NoticeHost {
        override fun get(path: String) = Answer(200, JSONObject().put("title", "Lan").put("body", "message $seq").put("url", "/c/$chat")
            .put("tag", chat).put("sender", "Lan").put("text", if (takenBack) "taken back" else "message $seq").put("seq", seq).toString())
        override fun post(path: String, json: String) = Answer(204, "")
        override fun open(context: Context, path: String) = Intent(context, Activity::class.java)
        override val receiver = NoticeActions::class.java
        override fun colour(context: Context) = 0
        override fun bubble(context: Context, conversation: String, notice: Notice): Bubble {
            val window = Intent(Intent.ACTION_VIEW).setClass(context, Activity::class.java)
            context.getSystemService(ShortcutManager::class.java)
                .pushDynamicShortcut(ShortcutInfo.Builder(context, conversation).setShortLabel("Lan").setIntent(window).setLongLived(true).build())
            return Bubble(conversation, PendingIntent.getActivity(context, 0, window, PendingIntent.FLAG_MUTABLE),
                IconCompat.createWithResource(context, android.R.drawable.sym_action_chat))
        }
    }

    private fun shell(command: String) = ParcelFileDescriptor.AutoCloseInputStream(instrumentation.uiAutomation.executeShellCommand(command))
        .use { it.readBytes() }

    @Before
    fun allowed() {
        instrumentation.uiAutomation.grantRuntimePermission(context.packageName, android.Manifest.permission.POST_NOTIFICATIONS)
        shell("settings put secure notification_bubbles 1")
        shell("cmd notification set_bubbles ${context.packageName} 1")
        Notices.host = host
        Notices.channels(context)
    }

    @After
    fun cleared() = manager.cancelAll()

    private fun shown(): Notification? = manager.activeNotifications.firstOrNull { it.tag == chat }?.notification

    /** Android takes a moment to hold what was posted. */
    private fun until(what: String, true_: () -> Boolean) {
        repeat(100) {
            if (true_()) return
            Thread.sleep(100)
        }
        throw AssertionError("never: $what")
    }

    private fun message(id: String = "m${seq + 1}") {
        seq++
        Notices.show(context, Push.Message(chat, id))
        until("bubbled") { shown()?.let { it.flags and Notification.FLAG_BUBBLE != 0 && linesOf(it).last() == "message $seq" } == true }
    }

    private fun linesOf(notification: Notification): List<String> =
        NotificationCompat.MessagingStyle.extractMessagingStyleFromNotification(notification)?.messages?.map { it.text.toString() }.orEmpty()

    private fun hushed() = shown()?.bubbleMetadata?.isNotificationSuppressed == true

    // Requirement: NOT-29
    @Test
    fun reading_a_bubbled_chat_keeps_its_notification_out_of_sight() {
        message()

        Notices.clear(context, chat)

        until("hushed") { hushed() }
    }

    // Requirement: NOT-29
    @Test
    fun a_message_after_reading_shows_only_itself() {
        message()
        message()
        Notices.clear(context, chat)
        until("hushed") { hushed() }

        message()

        assertEquals(listOf("message 3"), linesOf(checkNotNull(shown())))
        assertFalse(hushed())
    }

    // Requirement: NOT-29
    @Test
    fun a_message_taken_back_leaves_the_bubble() {
        message("m1")

        takenBack = true
        Notices.recall(context, Push.Recall(chat, "m1"))

        until("replaced") { shown()?.let { "taken back" in linesOf(it) || it.extras.toString().contains("taken back") } == true }
        assertTrue(shown()?.bubbleMetadata != null)
    }

    // Requirement: NOT-28
    @Test
    fun a_chat_that_may_have_no_bubble_loses_its_notification() {
        message()

        Notices.shut(context, setOf(chat))

        until("gone") { shown() == null }
    }
}
