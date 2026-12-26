package io.github.quaint666.gom.core.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import io.github.quaint666.gom.core.chats.ChatList
import io.github.quaint666.gom.core.chats.Conversation
import io.github.quaint666.gom.core.say
import io.github.quaint666.gom.shared.Colours

/** The test tag of the list that scrolls. */
const val CHATS = "chats"

private const val WIFI_OFF_1 = "M2 8.8a15 15 0 0 1 20 0"
private val WIFI_OFF = arrayOf(WIFI_OFF_1, "M5 12.5a10 10 0 0 1 14 0", "M8.5 16a5 5 0 0 1 7 0", "M12 19.5h.01", "M3 3l18 18")

/** One thing the list draws, with the key it keeps its place by. */
private sealed class Entry(val key: String) {
    class Board(val chat: Conversation) : Entry(chat.id)
    class Cards(val chats: List<Conversation>) : Entry(chats.joinToString("+") { "pin:${it.id}" })
    class Line(val chat: Conversation) : Entry(chat.id)
}

/** The announcements, the pinned ones as cards two to a row, then the rest; hidden ones are left out (`pages/chat.tsx`). */
private fun entriesOf(chats: List<Conversation>): List<Entry> {
    val shown = chats.filterNot { it.hidden }
    val (board, others) = shown.partition { it.announcements }
    val (pinned, rest) = others.partition { it.pinned }
    return board.map { Entry.Board(it) } + pinned.chunked(2).map { Entry.Cards(it) } + rest.map { Entry.Line(it) }
}

/**
 * The list of chats: what [state] has of it, the line saying there is no connection, and pull to fetch again. [scroll] is the
 * caller's, so that the list is where it was on coming back (MSG-63).
 */
@Composable
fun ChatListScreen(state: ChatList.State, context: RowContext, scroll: LazyListState, refreshing: Boolean, refresh: () -> Unit) {
    val words = LocalWords.current
    val look = LocalLook.current
    Column(Modifier.fillMaxSize()) {
        Brand(Modifier.fillMaxWidth().background(look.colour(look.pair.surface)).padding(horizontal = 14.dp, vertical = 12.dp), mark = 28.dp)
        if (state.offline) Offline(words.chat.offline)
        Column(Modifier.padding(horizontal = 12.dp)) { ErrorBox(state.failure?.let { words.say(it) }) }
        PullDown(refreshing, refresh, words.common.retry, Modifier.weight(1f).fillMaxWidth()) {
            val entries = remember(state.chats) { state.chats?.let(::entriesOf) }
            if (entries != null) Entries(entries, context, scroll)
        }
    }
}

@Composable
private fun Entries(entries: List<Entry>, context: RowContext, scroll: LazyListState) {
    val words = LocalWords.current
    // A conversation that moves up must not take the person along: the list otherwise follows its first row, wherever that goes.
    val before = remember { arrayOf<List<String>>(emptyList()) }
    val keys = entries.map { it.key }
    // After composing and before measuring, where reading the place does not compose again each time it changes.
    SideEffect {
        if (before[0] == keys) return@SideEffect
        val first = scroll.firstVisibleItemIndex
        val offset = scroll.firstVisibleItemScrollOffset
        val held = before[0].getOrNull(first)
        if (held != null && ((first == 0 && offset == 0) || keys.indexOf(held) in 0 until first)) {
            scroll.requestScrollToItem(first, offset)
        }
        before[0] = keys
    }
    LazyColumn(Modifier.fillMaxSize().testTag(CHATS), state = scroll) {
        if (entries.isEmpty()) {
            // Something to scroll, so that an empty list can still be pulled.
            item(key = "empty") { Empty(Modifier.fillParentMaxSize(), words.chat.emptyTitle, words.chat.emptyLead) }
        }
        items(entries, key = { it.key }, contentType = { it::class }) { entry ->
            when (entry) {
                is Entry.Board -> BoardRow(entry.chat, context)
                is Entry.Line -> ChatRow(entry.chat, context)
                is Entry.Cards -> Row(
                    Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 4.dp).height(IntrinsicSize.Min),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) { for (chat in entry.chats) PinnedCard(chat, context, Modifier.weight(1f).fillMaxHeight()) }
            }
        }
    }
}

@Composable
private fun Empty(modifier: Modifier, title: String, lead: String) {
    Column(modifier.padding(24.dp), verticalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterVertically),
        horizontalAlignment = Alignment.CenterHorizontally) {
        Filled(LocalLook.current.colour(LocalLook.current.pair.link), LOGO, box = 100f, size = 56.dp)
        BasicText(title, style = style(LocalLook.current.pair.text, 20, FontWeight.Bold, TextAlign.Center))
        Lead(lead, centred = true)
    }
}

/** There is no connection: what is shown is what the phone kept (MSG-62). */
@Composable
private fun Offline(said: String) {
    val look = LocalLook.current
    Row(Modifier.fillMaxWidth().background(look.colour(Colours.warnBg)).padding(horizontal = 14.dp, vertical = 10.dp),
        horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
        Icon(look.colour(Colours.warnText), *WIFI_OFF, size = 20.dp)
        BasicText(said, style = style(Colours.warnText, 14))
    }
}
