package io.github.quaint666.gom.core.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.autofill.ContentType
import io.github.quaint666.gom.core.chats.Conversation
import io.github.quaint666.gom.core.chats.GroupThread
import io.github.quaint666.gom.core.chats.preview
import io.github.quaint666.gom.core.chats.threadOf
import io.github.quaint666.gom.core.e2e.E2e
import io.github.quaint666.gom.core.e2e.Envelope64
import io.github.quaint666.gom.shared.Words
import io.github.quaint666.gom.core.chats.ThreadsApi
import io.github.quaint666.gom.shared.Colours

internal val ICON_THREADS = arrayOf("M4 4h11v9H9l-4 3v-3H4z", "M18 9h2v9h-1v3l-4-3h-5v-2")
private val ICON_NEW = arrayOf("M12 5v14", "M5 12h14")

/** What has been asked of each group's threads. [load] blocks: never on the main thread. */
class Threads(private val api: ThreadsApi) {
    private var lists by mutableStateOf(emptyMap<String, List<GroupThread>>())
    /** The groups asked about, whether or not an answer came. */
    private var asked by mutableStateOf(emptySet<String>())

    fun load(group: String) {
        val got = api.list(group)
        synchronized(this) {
            if (got != null) lists = lists + (group to got)
            asked = asked + group
        }
    }

    fun of(group: String): List<GroupThread> = lists[group].orEmpty()
    fun asked(group: String): Boolean = group in asked
    fun held(id: String): GroupThread? = lists.values.firstNotNullOfOrNull { all -> all.firstOrNull { it.id == id } }
    fun unread(group: String): Int = of(group).sumOf { it.unread }
    fun start(group: String, name: String, rootMessage: String?) = api.start(group, name, rootMessage)
    fun close(thread: String, closed: Boolean) = api.close(thread, closed)
}

/**
 * The line under each thread's name, worded as a chat's in the list, a sealed one opened on this phone. [chars] is how much of a
 * message a line carries. Blocks: never on the main thread.
 */
internal fun threadUnder(group: Conversation, all: List<GroupThread>, me: String, words: Words, e2e: E2e?, chars: Int,
    unopened: MutableSet<Envelope64>): Map<String, String> {
    val rows = all.map { group.threadOf(it.id, it) }
    val opened = previews(e2e, me, rows, unopened)
    return rows.associate { it.id to preview(it.reading(opened[it.id], chars), me, words) }
}

/** A count of unread messages on a thread's row or line. */
@Composable
private fun Count(count: Int) {
    val words = LocalWords.current
    val look = LocalLook.current
    val said = words.chat.unreadCount(count)
    BasicText(if (count > 99) "99+" else count.toString(),
        Modifier.clip(CircleShape).background(look.colour(look.pair.badge)).semantics { contentDescription = said }.padding(horizontal = 7.dp),
        style = style(Colours.onBtn, 13, FontWeight.SemiBold, TextAlign.Center))
}

/** One row of the list of threads. */
@Composable
private fun ThreadChoice(label: String, icon: Array<String>, unread: Int = 0, chosen: Boolean = false, under: String? = null,
    act: () -> Unit) {
    val look = LocalLook.current
    Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).clip(RoundedCornerShape(8.dp))
        .background(look.colour(if (chosen) look.pair.tint else look.pair.surface))
        .clickable(role = Role.Button, onClick = act).semantics { selected = chosen }.padding(horizontal = 8.dp, vertical = 8.dp),
        horizontalArrangement = Arrangement.spacedBy(16.dp), verticalAlignment = Alignment.CenterVertically) {
        Icon(look.colour(look.pair.link), *icon)
        Column(Modifier.weight(1f)) {
            BasicText(label, style = style(look.pair.text, 16), maxLines = 1, overflow = TextOverflow.Ellipsis)
            under?.let { BasicText(it, style = style(look.pair.muted, 13), maxLines = 1, overflow = TextOverflow.Ellipsis) }
        }
        if (unread > 0) Count(unread)
    }
}

/** The group's threads, over the conversation: the way back to the main chat, the open ones, a new one, and the closed ones. */
@Composable
internal fun ThreadsSheet(all: List<GroupThread>, asked: Boolean, here: String, group: String, open: (String) -> Unit, new: () -> Unit,
    close: () -> Unit,
    /** What stands under each thread's name, by its id. */
    under: Map<String, String> = emptyMap(),
    /** The group's audio rooms' part of the list, above the threads. */
    rooms: (@Composable () -> Unit)? = null) {
    val words = LocalWords.current
    var shut by rememberSaveable { mutableStateOf(false) }
    Sheet(words.threads.title, close) {
        ThreadChoice(words.threads.mainChat, ICON_USERS, chosen = here == group) { open(group) }
        Divider()
        rooms?.let {
            it()
            Divider()
        }
        BasicText(words.threads.title.uppercase(), Modifier.padding(horizontal = 8.dp, vertical = 4.dp).semantics { heading() },
            style = style(LocalLook.current.pair.muted, 13, FontWeight.SemiBold))
        val (closed, live) = all.partition { it.closed }
        for (thread in live) ThreadChoice(thread.name, ICON_THREADS, thread.unread, chosen = here == thread.id, under = under[thread.id]) {
            open(thread.id)
        }
        if (all.isEmpty()) Hint(if (asked) words.threads.none else words.common.loading)
        Choice(words.threads.new, ICON_NEW, act = new)
        if (closed.isNotEmpty()) Choice(words.threads.closed(closed.size), ICON_LOCK) { shut = !shut }
        if (shut) for (thread in closed) ThreadChoice(thread.name, ICON_LOCK, thread.unread, chosen = here == thread.id,
            under = under[thread.id]) { open(thread.id) }
    }
}

/** The name of a new thread; [start] is given it trimmed. */
@Composable
internal fun NewThreadSheet(most: Int, busy: Boolean, failure: String?, start: (String) -> Unit, close: () -> Unit) {
    val words = LocalWords.current
    val name = rememberTextFieldState()
    val focus = remember { FocusRequester() }
    Sheet(words.threads.new, close) {
        Column(Modifier.padding(vertical = 4.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            BasicText(words.threads.new, Modifier.semantics { heading() }, style = style(LocalLook.current.pair.text, 18, FontWeight.SemiBold))
            ErrorBox(failure)
            Field(words.threads.name, name, ContentType.PersonFullName, KeyboardType.Text, focus = focus, most = most.takeIf { it > 0 },
                placeholder = words.threads.namePlaceholder, onDone = { name.text.toString().trim().takeIf { it.isNotEmpty() }?.let(start) })
            Hint(words.threads.nameReadable)
            Button(words.threads.start, enabled = !busy && name.text.isNotBlank()) { start(name.text.toString().trim()) }
        }
    }
    androidx.compose.runtime.LaunchedEffect(focus) { focus.requestFocus() }
}

/** The line under a message a thread was started from; a second thread from it has a second line. */
@Composable
internal fun ThreadLine(thread: GroupThread, open: () -> Unit) {
    val words = LocalWords.current
    val look = LocalLook.current
    Row(Modifier.padding(top = 4.dp).heightIn(min = 48.dp).clip(RoundedCornerShape(16.dp)).clickable(role = Role.Button, onClick = open)
        .background(look.colour(look.pair.surface)).padding(horizontal = 12.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
        Icon(look.colour(look.pair.link), *ICON_THREADS, size = 18.dp)
        BasicText(thread.name, Modifier.weight(1f, fill = false), style = style(look.pair.text, 14, FontWeight.SemiBold), maxLines = 1,
            overflow = TextOverflow.Ellipsis)
        BasicText("· ${words.threads.replies(thread.replies)}", style = style(look.pair.muted, 14), maxLines = 1)
        if (thread.unread > 0) Count(thread.unread)
    }
}
