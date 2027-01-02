package io.github.quaint666.gom.core.screens

import androidx.activity.compose.LocalOnBackPressedDispatcherOwner
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.LifecycleStartEffect
import io.github.quaint666.gom.core.Gom
import io.github.quaint666.gom.core.Me
import io.github.quaint666.gom.core.chats.ThreadsApi
import io.github.quaint666.gom.core.chats.find
import io.github.quaint666.gom.core.live.watchNetwork
import io.github.quaint666.gom.core.share.mayBubble
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext

/**
 * The one chat of a bubble (NOT-27): its messages and message field. [full] opens anything else in the whole app, at a path on
 * Gom; [gone]: there is no longer a chat to show here.
 */
@Composable
fun BubbleScreen(gom: Gom, chat: String, full: (String) -> Unit, gone: () -> Unit) {
    val appearance = remember(gom) { Appearance(gom.kept) }
    var me by remember { mutableStateOf<Me?>(null) }
    /** The sign-in this window was opened under. */
    var opened by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(gom) {
        me = withContext(Dispatchers.IO) {
            gom.carryOver()
            opened = gom.account.session
            gom.account.keptMe()
        }
        // Signed out, there is nothing of anyone's to show (ACC-36).
        if (me == null) gone() else appearance.reload()
    }
    // The colours, the dark and the language are the app's as they are now, whatever they were when this was opened (SET-4).
    LifecycleResumeEffect(appearance) {
        appearance.reload()
        onPauseOrDispose { }
    }
    // Signed out, or in again, while the bubble was closed: what is drawn is of the sign-in before (ACC-36).
    LifecycleResumeEffect(me) {
        if (me != null && gom.account.session != opened) {
            me = null
            gone()
        }
        onPauseOrDispose { }
    }
    CompositionLocalProvider(LocalAppearance provides appearance) { GomLook(appearance.language, appearance.palette, appearance.shade) {
        val look = LocalLook.current
        Box(Modifier.fillMaxSize().background(look.colour(look.pair.bg)).statusBarFilled().emptyPressClosesKeyboard(),
            propagateMinConstraints = true) {
            val person = me ?: return@Box
            KeyGate(gom, person, gom.account::signOut, gone) { BubbleChat(gom, person, chat, full, gone) }
        }
    } }
}

@Composable
private fun BubbleChat(gom: Gom, me: Me, id: String, full: (String) -> Unit, gone: () -> Unit) {
    val backs = LocalOnBackPressedDispatcherOwner.current?.onBackPressedDispatcher
    val words = LocalWords.current
    val chats = remember(me.id) { gom.take(me) }
    DisposableEffect(chats) { onDispose { gom.give(chats) } }
    val window = remember { Any() }
    val view = LocalView.current
    DisposableEffect(view) { onDispose { gom.attachments.release(view) } }
    val writings = rememberSaveable(saver = Writing.keptIn(chats.writings)) { chats.writings }
    val state = chats.state
    val app = LocalContext.current.applicationContext
    LifecycleStartEffect(chats) {
        chats.enter()
        val network = watchNetwork(app) { chats.live.networkChanged() }
        onStopOrDispose {
            network.close()
            chats.leave()
        }
    }
    val threads = remember(me.id) { Threads(ThreadsApi { method, path, json -> gom.http.send(method, path, json) }) }
    // A thread's bubble: its group's row names it, and its group's threads say what it is.
    val of = state.chats?.firstOrNull { id in it.threads }?.id
    val found = state.chats?.find(id, threads.held(id))
    val group = of ?: found?.takeIf { it.group }?.home
    LaunchedEffect(group, chats.threadNews, chats.changes) {
        if (group != null) withContext(Dispatchers.IO) { threads.load(group) }
    }
    // Left, removed from, or hidden: nothing of it is shown, once the list has been asked for (NOT-28).
    val missing = chats.settled && state.chats != null && found == null && (of == null || threads.asked(of))
    val shut = missing || (found != null && !mayBubble(state.chats.orEmpty(), id))
    LaunchedEffect(shut, state.ended) {
        // A sign-in the person ended elsewhere takes what the phone holds with it, as in the whole app (ACC-31).
        if (state.ended) withContext(Dispatchers.IO) { gom.account.state() }
        if (shut || state.ended) gone()
    }
    LaunchedEffect(state) {
        withContext(Dispatchers.IO) {
            chats.reread()
            chats.reporting.listed(state.chats.orEmpty())
        }
    }
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(state) {
        while (true) {
            now = System.currentTimeMillis()
            delay(CLOCK_MS)
        }
    }
    // A thread is drawn once how far it was read is known, or known not to be had: it opens at what is new (MSG-41).
    if (found == null || shut || (found.thread != null && !threads.asked(found.home))) return
    Watches(gom, found.id)
    val shown = remember(chats, found.id) { chats.show(window, found.id) }
    DisposableEffect(shown) { onDispose { chats.hide(window, shown) } }
    var notice by remember { mutableStateOf<String?>(null) }
    val path = "/c/${found.id}"
    val whole = { full(path) }
    val here = ThreadsHere(if (found.group) threads.of(found.home) else emptyList(),
        state.chats.firstOrNull { it.id == found.home }?.title.orEmpty(), open = { full("/c/$it") }, list = whole,
        start = { whole() }, rooms = whole.takeIf { gom.rooms.available }, join = { whole })
    CompositionLocalProvider(LocalLarge provides { whole() }, LocalNotice provides { notice = it }) {
        Box(Modifier.fillMaxSize()) {
            ConversationScreen(gom, me, found, shown, chats.readable, chats.reporting, lasting(state.offline), now,
                writings.getOrPut(found.id) { Writing() }, back = { backs?.onBackPressed() }, backToAndroid = true, retry = chats::retry, discard = chats::discard,
                reconnect = chats::reconnect, sticker = { code, reply -> chats.sendSticker(found.id, code, reply) }, info = whole,
                myStickers = { whole() }, person = { whole() }, report = { whole() },
                forwards = Forwards(state.chats.orEmpty(), chats::forward, chats::takesReadable),
                typing = { chats.typing(found.id) }, threads = here, groupCard = whole, calls = { whole() }) { body, reply, mentions ->
                chats.send(found.id, body, reply, mentions)
            }
            notice?.let { said -> Notice(said, Modifier.align(Alignment.BottomCenter).navigationBarsPadding()) { notice = null } }
        }
    }
}
