package io.github.quaint666.gom.core.screens

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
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
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.LifecycleStartEffect
import io.github.quaint666.gom.core.Failure
import io.github.quaint666.gom.core.Gom
import io.github.quaint666.gom.core.Me
import io.github.quaint666.gom.core.chats.ChatList
import io.github.quaint666.gom.core.live.Live
import io.github.quaint666.gom.core.live.LiveListener
import io.github.quaint666.gom.core.live.PhoneTimers
import io.github.quaint666.gom.core.live.dial
import io.github.quaint666.gom.core.live.watchNetwork
import io.github.quaint666.gom.core.number
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONException
import org.json.JSONObject

private const val GEAR = "M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1 -2.8 2.8l-.1-.1a1.7 1.7 0 0 0 -1.8 -.3 1.7 1.7 0 0 0 -1 1.5V21" +
    "a2 2 0 1 1 -4 0v-.1a1.7 1.7 0 0 0 -1.1 -1.5 1.7 1.7 0 0 0 -1.8 .3l-.1.1a2 2 0 1 1 -2.8 -2.8l.1-.1a1.7 1.7 0 0 0 .3 -1.8 1.7 1.7 0 0 0 -1.5 -1H3" +
    "a2 2 0 1 1 0 -4h.1a1.7 1.7 0 0 0 1.5 -1.1 1.7 1.7 0 0 0 -.3 -1.8l-.1-.1a2 2 0 1 1 2.8 -2.8l.1.1a1.7 1.7 0 0 0 1.8 .3H9a1.7 1.7 0 0 0 1 -1.5V3" +
    "a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8 -.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0 -.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21" +
    "a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0 -1.5 1z M12 15a3 3 0 1 0 0 -6 3 3 0 0 0 0 6z"

/** How long there has to be no connection before the list says so: a quick reconnect on coming back says nothing (MSG-62). */
const val OFFLINE_AFTER_MS = 1_000L

/** [on], but only once it has stayed so for [OFFLINE_AFTER_MS]; off at once. */
@Composable
internal fun lasting(on: Boolean): Boolean {
    var lasted by remember { mutableStateOf(false) }
    LaunchedEffect(on) {
        if (on) delay(OFFLINE_AFTER_MS)
        lasted = on
    }
    return on && lasted
}

/** How often the times of the rows are looked at again, and a mute that has run out ends. */
private const val CLOCK_MS = 30_000L

/** Whether a frame says that the cards about the account are to be looked at again. */
private fun isAccountNews(text: String): Boolean = try {
    JSONObject(text).opt("t") == "notices"
} catch (_: JSONException) {
    false
}

/** The socket and the list it feeds, one pair for as long as the person's chats are on screen. */
private class Chats(gom: Gom, me: Me) : AutoCloseable {
    private val timers = PhoneTimers()
    /** How often the server has said there is news of the account. */
    var news by mutableIntStateOf(0)
        private set
    val list: ChatList = ChatList(me.id, gom.chats, { gom.http.get("/api/conversations") }, timers, { live.send(it) },
        { gom.client.kept()?.limits?.number("listPreviewChars") ?: 0 })
    val live: Live = Live(gom.http.dial(), timers, object : LiveListener {
        override fun ready() {
            // The server may have been restarted with other limits, or serve this app no longer.
            gom.client.read()
            list.connected()
        }

        override fun frame(text: String) {
            if (isAccountNews(text)) news++
            list.frame(text)
        }

        override fun lost() = list.lost()

        override fun ended(tooOld: Boolean) {
            if (tooOld) gom.http.refusedAsTooOld()
            list.ended()
        }
    })

    override fun close() {
        list.close()
        live.stop()
        timers.close()
    }
}

/**
 * What a signed-in member sees: their chats, a conversation opened from them, and Settings. [ended]: the server no longer takes the sign-in, or this app.
 */
@Composable
fun ChatsHome(gom: Gom, me: Me, signOut: () -> Failure?, signedOut: () -> Unit, ended: () -> Unit) {
    val words = LocalWords.current
    val scope = rememberCoroutineScope()
    val chats = remember(me.id) { Chats(gom, me) }
    val list = chats.list
    var state by remember(list) { mutableStateOf(ChatList.State()) }
    var now by remember { mutableStateOf(System.currentTimeMillis()) }
    var settings by rememberSaveable { mutableStateOf(false) }
    // Set when a new sign-in was answered "Not me": Settings then opens at the password.
    var notMe by rememberSaveable { mutableStateOf(false) }
    var open by rememberSaveable { mutableStateOf<String?>(null) }
    val tab = rememberListTab()

    DisposableEffect(chats) {
        list.listen { state = it }
        onDispose { chats.close() }
    }
    // The socket is held while the app is in front (DLV-12), and replaced when the phone's network changes (DLV-13).
    val app = LocalContext.current.applicationContext
    LifecycleStartEffect(chats) {
        val started = scope.launch(Dispatchers.IO) {
            list.restore()
            chats.live.start()
        }
        val network = watchNetwork(app) { chats.live.networkChanged() }
        onStopOrDispose {
            started.cancel()
            network.close()
            chats.live.stop()
        }
    }
    // On coming back the list is asked for again, after what was kept is on screen.
    LifecycleResumeEffect(list) {
        val asked = scope.launch(Dispatchers.IO) {
            list.restore()
            list.refresh()
        }
        onPauseOrDispose { asked.cancel() }
    }
    LaunchedEffect(Unit) {
        while (true) {
            delay(CLOCK_MS)
            now = System.currentTimeMillis()
        }
    }
    LaunchedEffect(state) {
        now = System.currentTimeMillis()
        if (state.ended || state.failure?.code == "app_update_required") ended()
    }

    val offline = lasting(state.offline)
    val chat = open?.let { id -> state.chats?.firstOrNull { it.id == id } }
    val look = LocalLook.current
    Box(Modifier.fillMaxSize().background(look.colour(look.pair.bg))) {
        Column(Modifier.fillMaxSize().safeDrawingPadding()) {
            if (chat != null) {
                ConversationStandIn(titleOf(chat)) { open = null }
                return@Column
            }
            Box(Modifier.weight(1f).fillMaxWidth()) {
                if (settings) {
                    BackHandler { settings = false; notMe = false }
                    SettingsScreen(gom, me, signOut, signedOut, start = if (notMe) ACCOUNT else null, notMe = notMe)
                } else {
                    Column {
                        AccountNotices(gom, chats.news) { notMe = true; settings = true }
                        ListTab(tab, gom, me, list, state.copy(offline = offline), now) { open = it }
                    }
                }
            }
            Tabs(settings) { settings = it; notMe = false }
        }
        if (chat == null && !settings) ListMenu(tab, gom, list, state, now)
    }
}

/** A conversation's name and the way back, until the chat screen is built. */
@Composable
private fun ConversationStandIn(title: String, back: () -> Unit) {
    val words = LocalWords.current
    val look = LocalLook.current
    BackHandler { back() }
    Row(Modifier.fillMaxWidth().background(look.colour(look.pair.surface)).padding(4.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(
            Modifier.size(48.dp).clip(RoundedCornerShape(24.dp)).clickable(role = Role.Button, onClick = back)
                .semantics { contentDescription = words.common.back },
            contentAlignment = Alignment.Center,
        ) { Icon(look.colour(look.pair.text), "M15 5l-7 7 7 7") }
        BasicText(title, Modifier.weight(1f).semantics { heading() }, style = style(look.pair.text, 18, FontWeight.SemiBold), maxLines = 1,
            overflow = TextOverflow.Ellipsis)
    }
}

/** The places at the foot, the one you are in lit by a pill (`.tabbar`). */
@Composable
private fun Tabs(settings: Boolean, choose: (Boolean) -> Unit) {
    val words = LocalWords.current
    val look = LocalLook.current
    Row(Modifier.fillMaxWidth().background(look.colour(look.pair.surface)).padding(horizontal = 8.dp, vertical = 4.dp).selectableGroup(),
        horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        for ((lit, label) in listOf(false to words.common.chats, true to words.common.settings)) {
            val chosen = lit == settings
            val tint = look.colour(if (chosen) look.pair.tintText else look.pair.muted)
            val pill = RoundedCornerShape(16.dp)
            Column(
                Modifier.weight(1f).heightIn(min = 56.dp).clip(pill)
                    .background(if (chosen) look.colour(look.pair.tint) else androidx.compose.ui.graphics.Color.Transparent)
                    .selectable(selected = chosen, role = Role.Tab) { choose(lit) }.padding(vertical = 6.dp),
                horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                if (lit) Filled(tint, GEAR, box = 24f, size = 24.dp) else Filled(tint, LOGO, box = 100f, size = 24.dp)
                BasicText(label, style = style(if (chosen) look.pair.tintText else look.pair.muted, 13, FontWeight.SemiBold, TextAlign.Center))
            }
        }
    }
}
