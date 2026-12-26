package io.github.quaint666.gom.core.screens

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleResumeEffect
import io.github.quaint666.gom.core.Failure
import io.github.quaint666.gom.core.Gom
import io.github.quaint666.gom.core.Me
import io.github.quaint666.gom.core.chats.Conversation
import io.github.quaint666.gom.core.say
import io.github.quaint666.gom.core.thread.Reporting
import io.github.quaint666.gom.core.thread.SendState
import io.github.quaint666.gom.core.thread.ThreadMessage
import io.github.quaint666.gom.core.thread.ThreadRow
import io.github.quaint666.gom.core.thread.threadRows
import java.time.ZoneId
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** The test tag of the messages that scroll. */
const val THREAD = "thread"

private const val BACK = "M15 5l-7 7 7 7"
private const val DOWN = "M5 9l7 7 7-7"

/** How near the end still counts as looking at the newest message. */
private val NEAR_END = 80.dp

/**
 * A conversation (`pages/chat.tsx`'s thread pane): its name, then the messages the phone kept and after them the server's, opening at
 * the first unread one. [chat] is its row of the list, [open] what is held of it while it is on screen.
 */
@Composable
fun ConversationScreen(gom: Gom, me: Me, chat: Conversation, open: OpenThread, reporting: Reporting, offline: Boolean, now: Long,
    back: () -> Unit, retry: (String) -> Unit, discard: (String) -> Unit, composer: @Composable () -> Unit) {
    val words = LocalWords.current
    val scope = rememberCoroutineScope()
    val state = open.state
    var reached by rememberSaveable(chat.id) { mutableStateOf<Long?>(null) }
    // What was read when it was opened: the divider stays where it was while the chat is read.
    val lastRead by rememberSaveable(chat.id) { mutableLongStateOf(chat.lastReadSeq) }
    val unread by rememberSaveable(chat.id) { mutableStateOf(chat.unread) }
    BackHandler(onBack = back)

    LaunchedEffect(open) {
        withContext(Dispatchers.IO) {
            open.thread.restore(reached)
            open.thread.load(chat.lastSeq)
            open.loadReads()
            if (chat.group) open.loadMembers()
        }
    }
    LaunchedEffect(state.messages) { if (state.messages != null) reached = open.thread.from }
    // A message that runs out leaves the screen when it does, not at the next thing that happens (MSG-46).
    LaunchedEffect(state.messages) {
        val next = state.messages?.mapNotNull { it.expiresAt }?.minOrNull() ?: return@LaunchedEffect
        delay((next - System.currentTimeMillis()).coerceAtLeast(0) + 1)
        withContext(Dispatchers.IO) { open.thread.reread() }
    }

    Column(Modifier.fillMaxSize()) {
        Header(chat, gom, back)
        if (offline) Offline(words.chat.offline)
        val messages = state.messages
        Column(Modifier.padding(horizontal = 12.dp)) {
            ErrorBox(state.failure?.takeIf { messages.isNullOrEmpty() }?.let { words.say(it) })
        }
        Box(Modifier.weight(1f).fillMaxWidth()) {
            // Composed once there is something to show, so that a redrawn screen finds the place it was reading (MSG-67).
            if (messages != null) {
                val context = RowsContext(me.id, chat.group, ZoneId.systemDefault(), gom.pictures,
                    avatarOf = { id -> if (id == chat.peerId) chat.avatar else open.avatars[id] },
                    tick = tickOf(open, chat, me.id), retry = retry, discard = discard,
                    why = { words.say(Failure(it), gom.client.kept()?.limits.orEmpty()) })
                val pending = open.pending
                val rows = remember(messages, pending, words, now / 60_000) {
                    threadRows(messages, pending, if (chat.announcements) "" else me.id, lastRead, unread, now, context.zone, words)
                }
                Messages(rows, context, chat, state.hasOlder, state.loadingOlder, fetched = state.fetched,
                    older = { scope.launch(Dispatchers.IO) { open.thread.older() } },
                    read = { upTo -> scope.launch(Dispatchers.IO) { reporting.read(chat.id, maxOf(upTo, chat.lastSeq)) } })
            }
        }
        when {
            // Encrypted chats are not opened by this app yet: nothing is written into one.
            state.messages?.any { it.sealed } == true -> NoComposer(words.chat.cannotOpen)
            chat.announcements && !me.owner -> NoComposer(words.chat.ownerOnlyPost)
            chat.kind == "direct" && chat.peerId == null -> NoComposer(words.chat.peerDeletedNote)
            !state.gone -> composer()
        }
    }
}

/** The mark on your own message: one check once the server has it, two once it has reached everyone else (MSG-36). */
private fun tickOf(open: OpenThread, chat: Conversation, me: String): (ThreadMessage) -> Tick? {
    val others = if (chat.group) maxOf(1, chat.memberCount - 1) else 1
    val reads = open.reads
    return { message ->
        when {
            message.senderId != me || message.state != null || message.deleted || message.notice != null -> null
            reads.delivered(message.seq, others) -> Tick.DELIVERED
            else -> Tick.SENT
        }
    }
}

@Composable
private fun Header(chat: Conversation, gom: Gom, back: () -> Unit) {
    val words = LocalWords.current
    val look = LocalLook.current
    Row(Modifier.fillMaxWidth().background(look.colour(look.pair.surface)).padding(4.dp), verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Box(
            Modifier.size(48.dp).clip(CircleShape).clickable(role = Role.Button, onClick = back).semantics { contentDescription = words.common.back },
            contentAlignment = Alignment.Center,
        ) { Icon(look.colour(look.pair.text), BACK) }
        Avatar(chat, gom.pictures, 36.dp, square = chat.group)
        val name = titleOf(chat)
        // A group is named with its size (MSG-54).
        BasicText(if (chat.group) "$name (${chat.memberCount})" else name, Modifier.weight(1f).semantics { heading() },
            style = style(look.pair.text, 18, FontWeight.SemiBold), maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

@Composable
private fun Messages(rows: List<ThreadRow>, context: RowsContext, chat: Conversation, hasOlder: Boolean, loading: Boolean, fetched: Boolean,
    older: () -> Unit, read: (Long) -> Unit) {
    val words = LocalWords.current
    val list = rememberLazyListState()
    // Newest first, drawn from the bottom up: what is read stays put as older pages come in above it, and the keyboard taking room
    // leaves the newest in view (MSG-40, 45).
    val shown = remember(rows) { rows.asReversed() }
    val near = with(LocalDensity.current) { NEAR_END.roundToPx() }
    val atEnd by remember(list) { derivedStateOf { list.firstVisibleItemIndex == 0 && list.firstVisibleItemScrollOffset <= near } }

    // While the newest is in view, a new one is brought into view, and one you send always is (MSG-42 to 44).
    val before = remember(list) { arrayOf<String?>(null) }
    SideEffect {
        val newest = shown.firstOrNull()?.key
        val sending = (shown.firstOrNull() as? ThreadRow.Said)?.message?.state == SendState.SENDING ||
            (shown.firstOrNull() as? ThreadRow.Said)?.message?.state == SendState.QUEUED
        if (before[0] != null && before[0] != newest &&
            (sending || (list.firstVisibleItemIndex == 0 && list.firstVisibleItemScrollOffset <= near))) {
            list.requestScrollToItem(0)
        }
        before[0] = newest
    }
    val placed = openAtUnread(list, shown, fetched)

    val newest = rows.maxOfOrNull(::seqOf) ?: 0L
    var seen by rememberSaveable { mutableLongStateOf(0) }
    if (atEnd) SideEffect { seen = maxOf(seen, newest) }
    // Read is: this chat open, the app in front, and its newest message on screen (MSG-20).
    var front by remember { mutableStateOf(false) }
    LifecycleResumeEffect(chat.id) {
        front = true
        onPauseOrDispose { front = false }
    }
    LaunchedEffect(front, atEnd, newest, placed) { if (front && atEnd && placed && newest > 0) read(newest) }

    Box(Modifier.fillMaxSize()) {
        LazyColumn(Modifier.fillMaxSize().testTag(THREAD), state = list, reverseLayout = true,
            contentPadding = PaddingValues(horizontal = 12.dp, vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(2.dp, Alignment.Top)) {
            items(shown, key = { it.key }, contentType = { it::class }) { ThreadRowView(it, context) }
            if (hasOlder) item(key = "older") {
                Box(Modifier.fillMaxWidth().padding(bottom = 8.dp), contentAlignment = Alignment.Center) {
                    Box(Modifier.widthIn(max = 280.dp)) { Button(words.chat.older, secondary = true, enabled = !loading, act = older) }
                }
            }
        }
        if (!atEnd) {
            val below = if (seen == 0L) 0 else rows.count { it is ThreadRow.Said && !it.mine && it.message.seq > seen }
            ToNewest(below, Modifier.align(Alignment.BottomCenter), list)
        }
    }
}

private fun seqOf(row: ThreadRow): Long = when (row) {
    is ThreadRow.Said -> row.message.seq
    is ThreadRow.Notice -> row.message.seq
    else -> 0L
}

/**
 * Once, when the server's messages are there: a chat with unread ones opens with the first of them at the top (MSG-41). True once
 * that is done: before it, what is on screen is not yet what the person is shown.
 */
@Composable
private fun openAtUnread(list: LazyListState, shown: List<ThreadRow>, fetched: Boolean): Boolean {
    var placed by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(fetched) {
        if (placed || !fetched) return@LaunchedEffect
        val divider = shown.indexOfFirst { it is ThreadRow.New }
        // Someone already reading further up is left where they are.
        if (divider >= 0 && list.firstVisibleItemIndex == 0) {
            list.scrollToItem(divider)
            list.layoutInfo.visibleItemsInfo.firstOrNull { it.index == divider }?.let { item ->
                val room = list.layoutInfo.viewportSize.height - list.layoutInfo.beforeContentPadding - list.layoutInfo.afterContentPadding
                // Up from the bottom edge to the top one; the list stops at its newest when there is not that much below.
                list.scroll { scrollBy(-(room - item.size).toFloat()) }
            }
        }
        placed = true
    }
    return placed
}

/** The way back to the newest, saying how many have arrived below (MSG-43). */
@Composable
private fun ToNewest(below: Int, modifier: Modifier, list: LazyListState) {
    val words = LocalWords.current
    val look = LocalLook.current
    val scope = rememberCoroutineScope()
    val shape = RoundedCornerShape(24.dp)
    val said = if (below > 0) words.chat.newBelow(below) else words.chat.toLatest
    Row(
        modifier.padding(8.dp).heightIn(min = 48.dp).widthIn(min = 48.dp).clip(shape).background(look.colour(look.pair.surface))
            .border(1.dp, look.colour(look.pair.border), shape).clickable(role = Role.Button) { scope.launch { list.scrollToItem(0) } }
            .semantics(mergeDescendants = true) { contentDescription = said }.padding(horizontal = 14.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally), verticalAlignment = Alignment.CenterVertically,
    ) {
        if (below > 0) BasicText(said, style = style(look.pair.link, 14, FontWeight.SemiBold, TextAlign.Center))
        Icon(look.colour(look.pair.link), DOWN, size = 20.dp)
    }
}
