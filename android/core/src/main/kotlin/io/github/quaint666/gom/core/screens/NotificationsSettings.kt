package io.github.quaint666.gom.core.screens

import android.Manifest
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleResumeEffect
import io.github.quaint666.gom.core.Gom
import io.github.quaint666.gom.core.live.PhoneTimers
import io.github.quaint666.gom.core.notify.PushCard
import io.github.quaint666.gom.core.notify.PushServer
import io.github.quaint666.gom.core.notify.PushSetting
import io.github.quaint666.gom.core.notify.PushStep
import io.github.quaint666.gom.core.say
import io.github.quaint666.gom.shared.Colours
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
    val view = remember(gom) { PushView(PushSetting(gom.notices, timers) { method, path, body -> gom.http.send(method, path, body) }).also { it.server = gom.seen.pages["push"] as PushServer? } }
    val scope = rememberCoroutineScope()
    LifecycleResumeEffect(view) {
        view.looked++
        val asked = scope.launch { withContext(Dispatchers.IO) { view.setting.read() }?.let {
            gom.seen.pages["push"] = it
            view.server = it
        } }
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

/**
 * The chat list's offer of notifications, once per device: "Bật" turns them on from here, "Để sau" or a refusal hides it for good;
 * it comes back when a registration is lost (NOT-1, 10).
 */
@Composable
internal fun PushOffer(gom: Gom) {
    // Nothing is asked of the server where they cannot work, or once it has been put away.
    val wanted = remember(gom) { gom.notices.available && gom.notices.service && !gom.kept.pushLater }
    if (!wanted) return
    val words = LocalWords.current
    val look = LocalLook.current
    val view = rememberPush(gom)
    val setting = view.setting
    val scope = rememberCoroutineScope()
    var busy by remember { mutableStateOf(false) }
    var put by rememberSaveable { mutableStateOf(false) }
    var failed by remember { mutableStateOf<String?>(null) }
    fun away() {
        gom.kept.pushLater = true
        put = true
    }
    fun register() {
        busy = true
        val level = (view.server as? PushServer.Device)?.level ?: "words"
        setting.registration { id ->
            scope.launch {
                val refused = id?.let { withContext(Dispatchers.IO) { setting.save(it, level) } }
                when {
                    id == null -> failed = words.app.phoneFailed
                    refused != null -> failed = words.say(refused)
                    else -> {
                        view.server = PushServer.Device(true, level)
                        put = true
                    }
                }
                busy = false
            }
        }
    }
    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted) register() else away()
    }
    // Looked at again each time the app comes to the front, as Android's settings may have changed.
    val offered = view.looked >= 0 && view.server?.let(setting::offers) == true
    if (put || (!offered && failed == null && !busy)) return
    Column(Modifier.fillMaxWidth().background(look.colour(look.pair.tint)).padding(horizontal = 14.dp, vertical = 10.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp)) {
        BasicText(failed ?: words.chat.pushOffer, style = style(look.pair.tintText, 14))
        if (failed == null) Button(words.chat.turnOn, enabled = !busy) {
            when (setting.step()) {
                PushStep.READY -> register()
                PushStep.ASK -> if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    gom.notices.asked()
                    permission.launch(Manifest.permission.POST_NOTIFICATIONS)
                }
                PushStep.DENIED -> away()
            }
        }
        Button(if (failed == null) words.chat.later else words.common.close, secondary = true, enabled = !busy) { away() }
    }
}

/** The row in Settings' list, saying how notifications are set now (SET-14). */
@Composable
internal fun NotificationsRow(gom: Gom, open: () -> Unit) {
    val words = LocalWords.current
    val view = rememberPush(gom)
    NavRow(NavIcons.notifications, words.settings.notifications, view.card?.let { summary(words, it) } ?: " ", act = open)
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
            if (refused == null) {
                view.server = PushServer.Device(true, level)
                // Turned on after all: a registration lost later is asked about again (NOT-1).
                gom.kept.pushLater = false
            }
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
                if (refused == null) {
                    view.server = PushServer.Device(false, level)
                    // Turned off by hand is a refusal too: the chat list does not offer them again.
                    gom.kept.pushLater = true
                }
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
            is PushCard.Switch -> Card {
                Toggle(words.settings.pushOn, card.on, set = ::turn)
                if (card.blocked || (card.on && card.channelOff)) {
                    Hint(if (card.blocked) words.app.phoneBlocked else words.app.phoneChannelOff)
                    Button(words.app.phoneSettings, secondary = true, act = gom.notices::openSettings)
                }
                if (card.on && card.bubblesOff) {
                    Hint(words.app.phoneBubblesOff)
                    Button(words.app.phoneSettings, secondary = true, act = gom.notices::openBubbleSettings)
                }
                if (card.on) {
                    BasicText(words.settings.pushShows, style = style(LocalLook.current.pair.text, 14, FontWeight.SemiBold))
                    Segments(listOf("words" to words.settings.pushLevelWords, "name" to words.settings.pushLevelName,
                        "nothing" to words.settings.pushLevelNothing), card.level, ::choose)
                    val preview = when (card.level) {
                        "name" -> words.settings.pushPreview.name
                        "nothing" -> words.settings.pushPreview.nothing
                        else -> words.settings.pushPreview.words
                    }
                    Hint(words.settings.pushPreviewLead)
                    PushPreview(preview[0], preview[1])
                    if (card.level == "words") Hint(words.settings.pushWordsNote)
                }
            }
        }
        status?.let { Hint(it) }
    }
}

/** A notification as it would be seen, with Gom's mark (`.push-preview`). */
@Composable
private fun PushPreview(title: String, words: String) {
    val look = LocalLook.current
    val shape = RoundedCornerShape(16.dp)
    Row(
        Modifier.fillMaxWidth().clip(shape).background(look.colour(look.pair.hover)).border(1.dp, look.colour(look.pair.border), shape)
            .padding(horizontal = 12.dp, vertical = 10.dp).semantics(mergeDescendants = true) {},
        horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.size(36.dp).clip(RoundedCornerShape(8.dp)).background(look.colour(look.pair.btn)).clearAndSetSemantics {},
            contentAlignment = Alignment.Center) { BasicText("G", style = style(Colours.onBtn, 16, FontWeight.Bold)) }
        Column(Modifier.weight(1f)) {
            BasicText(title, style = style(look.pair.text, 15, FontWeight.SemiBold))
            BasicText(words, style = style(look.pair.muted, 14))
        }
    }
}
