package io.github.quaint666.gom.core.screens

import android.Manifest
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.lifecycle.compose.LifecycleResumeEffect
import io.github.quaint666.gom.core.Gom
import io.github.quaint666.gom.core.live.PhoneTimers
import io.github.quaint666.gom.core.notify.PushCard
import io.github.quaint666.gom.core.notify.PushServer
import io.github.quaint666.gom.core.notify.PushSetting
import io.github.quaint666.gom.core.notify.PushStep
import io.github.quaint666.gom.core.say
import io.github.quaint666.gom.shared.Words
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** This phone's notifications as a screen shows them: asked again each time it comes to the front, also from Android's settings. */
private class PushView(val setting: PushSetting) {
    var server by mutableStateOf<PushServer?>(null)
    /** How often the phone was looked at again: its permission may have changed. */
    var looked by mutableIntStateOf(0)

    val card: PushCard?
        get() = if (looked < 0) null else server?.let(setting::card)
}

@Composable
private fun rememberPush(gom: Gom): PushView {
    val timers = remember { PhoneTimers() }
    DisposableEffect(timers) { onDispose { timers.close() } }
    val view = remember(gom) { PushView(PushSetting(gom.notices, timers) { method, path, body -> gom.http.send(method, path, body) }) }
    val scope = rememberCoroutineScope()
    LifecycleResumeEffect(view) {
        view.looked++
        val asked = scope.launch { withContext(Dispatchers.IO) { view.setting.read() }?.let { view.server = it } }
        onPauseOrDispose { asked.cancel() }
    }
    return view
}

private fun summary(words: Words, card: PushCard): String = when (card) {
    is PushCard.Switch -> if (!card.on || card.blocked) words.settings.pushSummaryOff else when (card.level) {
        "name" -> words.settings.pushSummary.name
        "nothing" -> words.settings.pushSummary.nothing
        else -> words.settings.pushSummary.words
    }
    PushCard.Blocked -> words.settings.pushSummaryOff
    is PushCard.Unavailable -> words.settings.pushSummaryNone
}

/** The row in Settings' list, saying how notifications are set now (SET-14). */
@Composable
internal fun NotificationsRow(gom: Gom, open: () -> Unit) {
    val words = LocalWords.current
    val view = rememberPush(gom)
    SettingsRow(words.settings.notifications, view.card?.let { summary(words, it) }, open)
}

/** Notifications for this phone: a switch, how much they say, or why it cannot have them (NOT-1, 2, 10, 15, 21). */
@Composable
internal fun NotificationsPart(gom: Gom, back: () -> Unit) {
    val words = LocalWords.current
    val view = rememberPush(gom)
    val setting = view.setting
    val scope = rememberCoroutineScope()
    var busy by remember { mutableStateOf(false) }
    var status by remember { mutableStateOf<String?>(null) }

    fun save(id: String, level: String, done: String) {
        scope.launch {
            val refused = withContext(Dispatchers.IO) { setting.save(id, level) }
            if (refused == null) view.server = PushServer.Device(true, level)
            status = refused?.let { words.say(it) } ?: done
            busy = false
        }
    }

    fun register(level: String) {
        busy = true
        setting.registration { id ->
            if (id != null) save(id, level, words.settings.pushTurnedOn)
            else scope.launch {
                status = words.app.phoneFailed
                busy = false
            }
        }
    }

    val level = (view.server as? PushServer.Device)?.level ?: "words"
    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        view.looked++
        if (granted) register(level) else status = words.settings.pushDenied
    }

    fun turn(on: Boolean) {
        if (busy) return
        status = null
        if (!on) {
            busy = true
            scope.launch {
                val refused = withContext(Dispatchers.IO) { setting.off() }
                if (refused == null) view.server = PushServer.Device(false, level)
                status = refused?.let { words.say(it) } ?: words.settings.pushTurnedOff
                busy = false
            }
            return
        }
        when (setting.step()) {
            PushStep.READY -> register(level)
            // Before Android 13 there is no question to put.
            PushStep.ASK -> if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                gom.notices.asked()
                permission.launch(Manifest.permission.POST_NOTIFICATIONS)
            }
            PushStep.DENIED -> status = words.settings.pushDenied
        }
    }

    fun choose(chosen: String) {
        if (busy) return
        status = null
        val id = gom.notices.id()
        if (id == null) {
            view.server = PushServer.Device(false, chosen)
            status = words.settings.pushGone
            return
        }
        busy = true
        save(id, chosen, words.settings.saved)
    }

    SettingsPage(words.settings.notifications, back) {
        when (val card = view.card) {
            null -> Hint(words.common.loading)
            is PushCard.Unavailable -> Hint(if (card.noService) words.app.phoneNoService else words.app.phoneUnsupported)
            PushCard.Blocked -> {
                Hint(words.app.phoneBlocked)
                Button(words.app.phoneSettings, secondary = true, act = gom.notices::openSettings)
            }
            is PushCard.Switch -> {
                Tick(words.settings.pushOn, card.on, set = ::turn)
                if (card.blocked || (card.on && card.channelOff)) {
                    Hint(if (card.blocked) words.app.phoneBlocked else words.app.phoneChannelOff)
                    Button(words.app.phoneSettings, secondary = true, act = gom.notices::openSettings)
                }
                if (card.on) {
                    SectionTitle(words.settings.pushShows)
                    Segments(listOf("words" to words.settings.pushLevelWords, "name" to words.settings.pushLevelName,
                        "nothing" to words.settings.pushLevelNothing), card.level, ::choose)
                    val preview = when (card.level) {
                        "name" -> words.settings.pushPreview.name
                        "nothing" -> words.settings.pushPreview.nothing
                        else -> words.settings.pushPreview.words
                    }
                    Hint(words.settings.pushPreviewLead)
                    Note(preview[0], preview[1])
                    if (card.level == "words") Hint(words.settings.pushWordsNote)
                }
            }
        }
        status?.let { Hint(it) }
    }
}
