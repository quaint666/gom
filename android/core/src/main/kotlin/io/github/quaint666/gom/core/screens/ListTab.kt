package io.github.quaint666.gom.core.screens

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.clearText
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import io.github.quaint666.gom.core.Gom
import io.github.quaint666.gom.core.Me
import io.github.quaint666.gom.core.calls.call
import io.github.quaint666.gom.core.calls.offers
import io.github.quaint666.gom.core.chats.ChatActions
import io.github.quaint666.gom.core.chats.ChatList
import io.github.quaint666.gom.core.chats.Person
import io.github.quaint666.gom.core.chats.friendsOf
import io.github.quaint666.gom.core.chats.search
import io.github.quaint666.gom.core.say
import java.time.ZoneId
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONException
import org.json.JSONObject

/** How long "Undo" stays after a conversation is hidden. */
private const val UNDO_MS = 5_000L

/** What the list keeps while a conversation or Settings is in its place: where it was, what was searched, the menu. */
@Stable
class ListTabState(val home: LazyListState, val other: LazyListState, val typed: TextFieldState, val scope: CoroutineScope) {
    var unread by mutableStateOf(false)
    /** The conversation whose menu is open. */
    var menu by mutableStateOf<String?>(null)
    /** The conversation just hidden, while "Undo" is offered. */
    var hidden by mutableStateOf<String?>(null)
    /** Why the last thing asked was not done. */
    var note by mutableStateOf<String?>(null)
    var refreshing by mutableStateOf(false)
}

@Composable
fun rememberListTab(): ListTabState {
    val home = rememberLazyListState()
    val other = rememberLazyListState()
    val typed = rememberTextFieldState()
    val scope = rememberCoroutineScope()
    return remember { ListTabState(home, other, typed, scope) }
}

/** The Chats tab: the list, its search and filter. [open] opens a conversation. */
@Composable
fun ListTab(tab: ListTabState, gom: Gom, me: Me, list: ChatList, state: ChatList.State, now: Long, retry: () -> Unit,
    addFriend: () -> Unit, newGroup: () -> Unit, unsent: (String) -> String = { "" }, open: (String) -> Unit) {
    val words = LocalWords.current
    var adding by rememberSaveable { mutableStateOf(false) }
    val query = tab.typed.text.toString()
    val searching = query.isNotBlank()
    var friends by remember { mutableStateOf(emptyList<Person>()) }
    // Asked for once a search begins, and again for the next one.
    LaunchedEffect(searching) {
        if (searching) friends = withContext(Dispatchers.IO) { gom.http.get("/api/friends").let { if (it.ok) friendsOf(it.body) else friends } }
    }
    if (searching) BackHandler { tab.typed.clearText() }
    val named = words.chat.announcements
    val shown = when {
        searching -> ListShown.Search(search(query, state.chats.orEmpty(), friends) { if (it.announcements) named else it.title.orEmpty() })
        tab.unread -> ListShown.Unread
        else -> ListShown.Home
    }

    fun start(person: Person) {
        tab.scope.launch {
            val id = withContext(Dispatchers.IO) {
                val answer = gom.http.send("POST", "/api/conversations/direct", JSONObject().put("gomId", person.gomId).toString())
                val id = try { if (answer.ok) JSONObject(answer.body).opt("id") as? String else null } catch (_: JSONException) { null }
                if (id != null) list.refresh()
                id
            }
            if (id != null) open(id)
        }
    }

    val context = RowContext(me.id, now, ZoneId.systemDefault(), gom.pictures, open = { chat ->
        // A hidden conversation comes back when opened (MSG-47).
        if (chat.hidden) tab.scope.launch(Dispatchers.IO) { if (ChatActions(gom.http).hide(chat.id, false) == null) list.refresh() }
        open(chat.id)
    }, menu = { tab.menu = it.id }, unsent = unsent)

    LaunchedEffect(tab.hidden) {
        if (tab.hidden != null) {
            delay(UNDO_MS)
            tab.hidden = null
        }
    }
    Box(Modifier.fillMaxSize()) {
        ChatListScreen(
            state, shown, tab.typed, context, if (shown == ListShown.Home) tab.home else tab.other, tab.refreshing,
            refresh = {
                if (!tab.refreshing) {
                    tab.refreshing = true
                    tab.note = null
                    tab.scope.launch {
                        try {
                            withContext(Dispatchers.IO) { list.refresh() }
                        } finally {
                            tab.refreshing = false
                        }
                    }
                }
            },
            filter = { tab.unread = it }, start = ::start, note = tab.note, retry = retry, addFriend = addFriend, plus = { adding = true },
        )
        // The "+": one icon, two ways in (CON-13).
        if (adding) Sheet(words.friends.plus, { adding = false }, menu = true) {
            Choice(words.friends.addFriend, NavIcons.groupWith.strokes) { adding = false; addFriend() }
            Choice(words.friends.newGroup, NavIcons.members.strokes) { adding = false; newGroup() }
        }
        tab.hidden?.let { id ->
            HiddenToast(Modifier.align(Alignment.BottomCenter)) {
                tab.hidden = null
                tab.scope.launch(Dispatchers.IO) { if (ChatActions(gom.http).hide(id, false) == null) list.refresh() }
            }
        }
    }
}

/** The open menu, over the list and the tabs. */
@Composable
fun ListMenu(tab: ListTabState, gom: Gom, list: ChatList, state: ChatList.State, now: Long, newGroup: (String) -> Unit) {
    val words = LocalWords.current
    val chats = state.chats.orEmpty()
    val chat = tab.menu?.let { id -> chats.firstOrNull { it.id == id } } ?: return
    val pins = chats.filter { it.pinned && !it.hidden && !it.announcements }.map { it.id }
    val call = { tab.menu = null; gom.calls.call(chat) }.takeIf { gom.calls.offers(chat) }
    RowMenu(chat, pins, now, ZoneId.systemDefault(), call = call, act = { act ->
        tab.menu = null
        tab.note = null
        tab.scope.launch {
            val refused = withContext(Dispatchers.IO) {
                act.ask(ChatActions(gom.http)).also {
                    if (it == null) {
                        // Deleted or left: what the phone holds of its messages goes too (MSG-65).
                        if (act.forgets) gom.chats.forget(chat.id)
                        list.refresh()
                    }
                }
            }
            when {
                refused == null -> if (act.hides) tab.hidden = chat.id
                refused.code == "pin_limit" -> tab.note = words.chat.pinChatLimit
                else -> tab.note = words.say(refused)
            }
        }
    }, newGroup = { tab.menu = null; newGroup(it) }, close = { tab.menu = null })
}
