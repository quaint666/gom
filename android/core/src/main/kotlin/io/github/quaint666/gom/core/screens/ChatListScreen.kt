package io.github.quaint666.gom.core.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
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
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalViewConfiguration
import androidx.compose.ui.platform.ViewConfiguration
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import io.github.quaint666.gom.core.chats.ChatList
import io.github.quaint666.gom.core.chats.Conversation
import io.github.quaint666.gom.core.chats.Found
import io.github.quaint666.gom.core.chats.Person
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
    class Friend(val person: Person) : Entry("friend:${person.gomId}")
    class Heading(name: String, val title: String) : Entry("heading:$name")
}

/** The announcements, the pinned ones as cards two to a row, then the rest; hidden ones are left out (`pages/chat.tsx`). */
private fun home(chats: List<Conversation>): List<Entry> {
    val shown = chats.filterNot { it.hidden }
    val (board, others) = shown.partition { it.announcements }
    val (pinned, rest) = others.partition { it.pinned }
    return board.map { Entry.Board(it) } + pinned.chunked(2).map { Entry.Cards(it) } + rest.map { Entry.Line(it) }
}

/** What the search finds, each part under its heading. */
private fun results(found: Found, friends: String, groups: String, hidden: String): List<Entry> = buildList {
    fun part(key: String, title: String, entries: List<Entry>) {
        if (entries.isEmpty()) return
        add(Entry.Heading(key, title))
        addAll(entries)
    }
    part("friends", friends, found.directs.map { Entry.Line(it) } + found.others.map { Entry.Friend(it) })
    part("groups", groups, found.groups.map { Entry.Line(it) })
    part("hidden", hidden, found.hidden.map { Entry.Line(it) })
}

/** What the list is showing: everything, the unread only, or what a search found. */
sealed interface ListShown {
    data object Home : ListShown
    data object Unread : ListShown
    data class Search(val found: Found) : ListShown
}

/**
 * The list of chats: what [state] has of it, the line saying there is no connection, the search and the filter, and pull to fetch
 * again. [scroll] is the caller's, so that the list is where it was on coming back (MSG-63).
 */
@Composable
fun ChatListScreen(state: ChatList.State, shown: ListShown, typed: TextFieldState, context: RowContext, scroll: LazyListState,
    refreshing: Boolean, refresh: () -> Unit, filter: (Boolean) -> Unit, start: (Person) -> Unit, note: String?, retry: () -> Unit,
    addFriend: () -> Unit, plus: () -> Unit) {
    val words = LocalWords.current
    val look = LocalLook.current
    Column(Modifier.fillMaxSize().background(look.colour(look.pair.surface))) {
        Row(Modifier.topBar().padding(horizontal = 18.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            Filled(look.colour(look.pair.link), LOGO, box = 100f, size = 22.dp)
            BasicText("Gom", style = style(look.pair.text, 19, FontWeight.Bold))
        }
        if (state.offline) Offline(words.chat.offline, retry)
        val chats = state.chats
        // The "+" stands at the end of the search, and alone where there is nothing to search yet.
        Row(Modifier.fillMaxWidth().padding(end = 14.dp), horizontalArrangement = Arrangement.End, verticalAlignment = Alignment.CenterVertically) {
            if (!chats.isNullOrEmpty()) Box(Modifier.weight(1f)) { SearchBox(typed, inset = 14.dp, hint = words.common.search, gap = 12.dp) }
            PlusButton(plus)
        }
        if (!chats.isNullOrEmpty() && shown !is ListShown.Search) UnreadFilter(shown == ListShown.Unread, filter)
        Column(Modifier.padding(horizontal = 12.dp)) { ErrorBox(note ?: state.failure?.let { words.say(it) }) }
        PullDown(refreshing, refresh, words.common.retry, Modifier.weight(1f).fillMaxWidth()) {
            val said = words.chat
            val entries = remember(chats, shown, words) {
                chats?.let {
                    when (shown) {
                        ListShown.Home -> home(it)
                        ListShown.Unread -> it.filter { chat -> !chat.hidden && (chat.unread > 0 || chat.markedUnread) }.map { chat -> Entry.Line(chat) }
                        is ListShown.Search -> results(shown.found, said.foundFriends, said.foundGroups, said.hiddenLabel)
                    }
                }
            }
            if (entries != null) {
                val empty: @Composable (Modifier) -> Unit = { modifier ->
                    when (shown) {
                        ListShown.Home -> Empty(modifier, said.emptyTitle, said.emptyLead, words.common.addFriends, addFriend)
                        ListShown.Unread -> Box(modifier.padding(24.dp)) { Hint(said.noUnread, centred = true) }
                        is ListShown.Search -> Box(modifier.padding(24.dp)) { Hint(said.noChatsFound, centred = true) }
                    }
                }
                Entries(entries, context, scroll, start, empty)
            }
        }
    }
}

@Composable
private fun Entries(entries: List<Entry>, context: RowContext, scroll: LazyListState, start: (Person) -> Unit,
    empty: @Composable (Modifier) -> Unit) {
    // A conversation that moves up must not take the person along: the list otherwise follows its first row, wherever that goes.
    val before = remember(scroll) { arrayOf<List<String>>(emptyList()) }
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
    // A finger held for half a second opens a row's menu (MSG-59).
    val device = LocalViewConfiguration.current
    val held = remember(device) { object : ViewConfiguration by device { override val longPressTimeoutMillis = 500L } }
    CompositionLocalProvider(LocalViewConfiguration provides held) {
        LazyColumn(Modifier.fillMaxSize().testTag(CHATS), state = scroll) {
            // Something to scroll, so that an empty list can still be pulled.
            if (entries.isEmpty()) item(key = "empty") { empty(Modifier.fillParentMaxSize()) }
            items(entries, key = { it.key }, contentType = { it::class }) { entry ->
                when (entry) {
                    is Entry.Board -> BoardRow(entry.chat, context)
                    is Entry.Line -> ChatRow(entry.chat, context)
                    is Entry.Friend -> FriendRow(entry.person, context.pictures) { start(entry.person) }
                    is Entry.Heading -> Heading(entry.title)
                    is Entry.Cards -> Row(
                        Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 4.dp).height(IntrinsicSize.Min),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) { for (chat in entry.chats) PinnedCard(chat, context, Modifier.weight(1f).fillMaxHeight()) }
                }
            }
        }
    }
}

@Composable
private fun Heading(title: String) = BasicText(
    title, Modifier.fillMaxWidth().padding(start = 14.dp, top = 12.dp, bottom = 4.dp).semantics { heading() },
    style = style(LocalLook.current.pair.muted, 14, FontWeight.SemiBold),
)

@Composable
private fun Empty(modifier: Modifier, title: String, lead: String, act: String, run: () -> Unit) {
    Column(modifier.padding(24.dp), verticalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterVertically),
        horizontalAlignment = Alignment.CenterHorizontally) {
        Filled(LocalLook.current.colour(LocalLook.current.pair.link), LOGO, box = 100f, size = 56.dp)
        BasicText(title, style = style(LocalLook.current.pair.text, 20, FontWeight.Bold, TextAlign.Center))
        Lead(lead, centred = true)
        Button(act, act = run)
    }
}

/** There is no connection: what is shown is what the phone kept (MSG-62). */
@Composable
internal fun Offline(said: String, retry: () -> Unit) {
    val look = LocalLook.current
    Row(Modifier.fillMaxWidth().background(look.colour(Colours.warnBg)).padding(horizontal = 14.dp, vertical = 10.dp),
        horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
        Icon(look.colour(Colours.warnText), *WIFI_OFF, size = 20.dp)
        BasicText(said, Modifier.weight(1f), style = style(Colours.warnText, 14))
        SmallButton(LocalWords.current.common.retry, act = retry)
    }
}
