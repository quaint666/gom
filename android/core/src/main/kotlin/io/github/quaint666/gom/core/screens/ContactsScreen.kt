package io.github.quaint666.gom.core.screens

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalViewConfiguration
import androidx.compose.ui.platform.ViewConfiguration
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import io.github.quaint666.gom.core.Gom
import io.github.quaint666.gom.core.chats.ChatActions
import io.github.quaint666.gom.core.chats.Conversation
import io.github.quaint666.gom.core.chats.MuteFor
import io.github.quaint666.gom.core.chats.Person
import io.github.quaint666.gom.core.chats.listTime
import io.github.quaint666.gom.core.chats.matches
import io.github.quaint666.gom.core.contacts.listing
import io.github.quaint666.gom.core.say
import io.github.quaint666.gom.shared.Colours
import java.time.ZoneId

/** What Contacts asks of what is around it. [newGroup] and [groupInfo] are the group screens'; null while there are none. */
class ContactsAround(
    val open: (String) -> Unit,
    val message: (gomId: String) -> Unit,
    /** The list of chats is asked for again: a group was muted or left. */
    val chatsChanged: (left: String?) -> Unit,
    val newGroup: ((with: String?) -> Unit)? = null,
    val groupInfo: ((String) -> Unit)? = null,
    /** Calls a friend from their chat; null in a build with no calls (CAL-39). */
    val call: ((gomId: String) -> Unit)? = null,
)

private const val PLUS = "M12 5v14M5 12h14"
private const val DOTS_DOWN = "M12 5h.01M12 12h.01M12 19h.01"
private val MORE = arrayOf("M5 12h.01", "M12 12h.01", "M19 12h.01")

/** Which menu is open over the list: the "+", a friend's or a group's. */
private sealed interface OpenMenu {
    data object Plus : OpenMenu
    data class Friend(val gomId: String) : OpenMenu
    data class Group(val id: String) : OpenMenu
}

/**
 * Contacts (CON-1): friends and groups in two tabs with a search, the requests waiting, and what was sent or blocked. [chats] is the
 * list of chats as held, null before there is one: the groups come from it, and when each friend was last talked with.
 */
@Composable
fun ContactsScreen(gom: Gom, contacts: ContactsHolder, chats: List<Conversation>?, around: ContactsAround) {
    LaunchedEffect(contacts.news) { contacts.loadBlocked() }
    var menu by remember { mutableStateOf<OpenMenu?>(null) }
    var leaving by remember { mutableStateOf<String?>(null) }
    Box(Modifier.fillMaxSize()) {
        val page = contacts.page
        if (page == ContactsPages.LIST) Lists(gom, contacts, chats.orEmpty(), around, leaving, { leaving = it }) { menu = it }
        else {
            BackHandler { contacts.open(ContactsPages.LIST) }
            ContactsPage(gom, contacts, page, around)
        }
        menu?.let { open -> Menus(gom, contacts, open, chats.orEmpty(), around, leave = { leaving = it }) { menu = null } }
    }
}

@Composable
private fun Lists(gom: Gom, contacts: ContactsHolder, chats: List<Conversation>, around: ContactsAround, leaving: String?,
    leave: (String?) -> Unit, menu: (OpenMenu) -> Unit) {
    val words = LocalWords.current
    val look = LocalLook.current
    val said = words.friends
    val lists = contacts.lists
    val query = contacts.search.text.toString()
    val searching = query.isNotBlank()
    val groupsTab = contacts.groups
    var sentOpen by rememberSaveable { mutableStateOf(false) }
    var blockedOpen by rememberSaveable { mutableStateOf(false) }
    Column(Modifier.fillMaxSize()) {
        Row(Modifier.topBar().padding(horizontal = 18.dp), verticalAlignment = Alignment.CenterVertically) {
            BasicText(said.title, Modifier.semantics { heading() }, style = barTitle())
        }
        Row(Modifier.fillMaxWidth().padding(horizontal = 18.dp), horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.weight(1f)) {
                SearchBox(contacts.search, if (groupsTab) said.findGroups else said.findFriends, inset = 0.dp, gap = 12.dp)
            }
            Box(Modifier.size(44.dp).clip(CircleShape).background(look.colour(look.pair.hover)).clickable(role = Role.Button) { menu(OpenMenu.Plus) }
                .semantics { contentDescription = said.plus }, contentAlignment = Alignment.Center) { Icon(look.colour(look.pair.text), PLUS) }
        }
        Box(Modifier.padding(horizontal = 18.dp)) {
            // Choosing another tab drops the question of leaving (CON-6).
            Segments(listOf(false to said.friendsTab, true to said.groupsTab), groupsTab) {
                contacts.groups = it
                leave(null)
            }
        }
        Column(Modifier.padding(horizontal = 12.dp)) { ErrorBox(contacts.error?.let { words.say(it) }) }

        val friends = lists?.friends.orEmpty()
        val groups = chats.filter { it.group }
        val lastTalk = chats.mapNotNull { chat -> chat.peerGomId?.let { it to chat.lastMessage?.createdAt } }.toMap()
        val device = LocalViewConfiguration.current
        // A finger held for half a second opens a row's menu (CON-4).
        val held = remember(device) { object : ViewConfiguration by device { override val longPressTimeoutMillis = 500L } }
        CompositionLocalProvider(LocalViewConfiguration provides held) {
            LazyColumn(Modifier.weight(1f).fillMaxWidth(), state = if (groupsTab) contacts.groupRows else contacts.friendRows) {
                val incoming = lists?.incoming.orEmpty()
                if (!groupsTab && incoming.isNotEmpty()) item(key = "requests") {
                    Box(Modifier.padding(horizontal = 18.dp, vertical = 8.dp)) {
                        SettingsRow(said.requestCount(incoming.size)) { contacts.open(ContactsPages.REQUESTS) }
                    }
                }
                if (!groupsTab) {
                    val found = friends.filter { matches("${it.name} ${it.gomId}", query) }
                    // Nothing is said of friends until the server has answered (UX-3).
                    if (lists != null && found.isEmpty()) item(key = "empty") { Empty(if (friends.isEmpty()) said.noFriends else said.noMatch) }
                    val shown = listing(found, searching, friends.size, { it.name }, { lastTalk[it.gomId] })
                    fun row(friend: Person, key: String) = item(key = key) {
                        ContactRow(friend.name, "@${friend.gomId}", friend.avatar, gom,
                            open = { contacts.open(ContactsPages.friend(friend.gomId)) }) { menu(OpenMenu.Friend(friend.gomId)) }
                    }
                    if (shown.recent.isNotEmpty()) {
                        item(key = "h:recent") { SectionHeading(words.common.recent) }
                        shown.recent.forEach { row(it, "r:${it.gomId}") }
                        item(key = "h:all") { SectionHeading(said.allCount(friends.size)) }
                    }
                    for ((letter, rows) in shown.letters) {
                        item(key = "l:$letter") { SectionHeading(letter) }
                        rows.forEach { row(it, "f:${it.gomId}") }
                    }
                    val sent = lists?.outgoing.orEmpty()
                    if (sent.isNotEmpty()) {
                        item(key = "sent") { Fold(said.outgoing, sent.size, sentOpen) { sentOpen = !sentOpen } }
                        if (sentOpen) sent.forEach { request ->
                            item(key = "s:${request.gomId}") {
                                val at = request.at?.let { " · " + listTime(it, System.currentTimeMillis(), ZoneId.systemDefault(), words) }
                                Answered(request.name, "@${request.gomId}${at.orEmpty()}", said.withdraw) {
                                    contacts.act(request.gomId) { contacts.api.withdraw(request.gomId) }
                                }
                            }
                        }
                    }
                    val blocked = contacts.blocked
                    if (blocked.isNotEmpty()) {
                        item(key = "blocked") { Fold(said.blocked, blocked.size, blockedOpen) { blockedOpen = !blockedOpen } }
                        if (blockedOpen) blocked.forEach { person ->
                            item(key = "b:${person.id}") {
                                Answered(person.name, null, said.unblock) { contacts.act(person.id) { contacts.api.unblock(person.id) } }
                            }
                        }
                    }
                } else {
                    val found = groups.filter { matches(it.title.orEmpty(), query) }
                    if (found.isEmpty()) item(key = "empty") { Empty(if (groups.isEmpty()) said.noGroups else said.noMatch) }
                    val shown = listing(found, searching, groups.size, { it.title.orEmpty() }, { it.lastMessage?.createdAt })
                    fun row(group: Conversation, key: String) = item(key = key) {
                        Column {
                            ContactRow(group.title ?: "…", words.common.members(group.memberCount), group.avatar, gom,
                                open = { around.open(group.id) }) { menu(OpenMenu.Group(group.id)) }
                            if (leaving == group.id) LeaveAsk(group, close = { leave(null) }) {
                                leave(null)
                                contacts.act(group.id, done = { around.chatsChanged(group.id) }) { ChatActions(gom.http).leave(group.id) }
                            }
                        }
                    }
                    if (shown.recent.isNotEmpty()) {
                        item(key = "h:recent") { SectionHeading(words.common.recent) }
                        shown.recent.forEach { row(it, "r:${it.id}") }
                        item(key = "h:all") { SectionHeading(said.allCount(groups.size)) }
                    }
                    // Headed by letter as friends are, so that both tabs look and space alike (H 2026-12-29; the pages list groups without).
                    for ((letter, rows) in shown.letters) {
                        item(key = "l:$letter") { SectionHeading(letter) }
                        rows.forEach { row(it, "g:${it.id}") }
                    }
                }
            }
        }
    }
}

@Composable
private fun SectionHeading(text: String) = BasicText(
    text, Modifier.fillMaxWidth().padding(start = 20.dp, top = 12.dp, bottom = 4.dp).semantics { heading() },
    style = style(LocalLook.current.pair.muted, 14, FontWeight.SemiBold),
)

@Composable
private fun Empty(text: String) = Box(Modifier.fillMaxWidth().padding(24.dp)) { Hint(text, centred = true) }

/** A friend or a group: a tap opens it, "⋯" or a held finger its menu (CON-4). */
@Composable
private fun ContactRow(name: String, under: String, avatar: String?, gom: Gom, open: () -> Unit, menu: () -> Unit) {
    val words = LocalWords.current
    val look = LocalLook.current
    val options = words.friends.optionsFor(name)
    val card = RoundedCornerShape(16.dp)
    Row(
        Modifier.fillMaxWidth().padding(horizontal = 18.dp, vertical = 4.dp).clip(card).background(look.colour(look.pair.surface))
            .border(1.dp, look.colour(look.pair.border), card)
            .combinedClickable(role = Role.Button, onLongClickLabel = options, onLongClick = menu, onClick = open)
            .heightIn(min = 64.dp).padding(start = 14.dp, end = 4.dp, top = 8.dp, bottom = 8.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically,
    ) {
        Avatar(name, avatar, gom.pictures, 48.dp)
        Column(Modifier.weight(1f)) {
            BasicText(name, style = style(look.pair.text, 16, FontWeight.SemiBold), maxLines = 1, overflow = TextOverflow.Ellipsis)
            BasicText(under, style = style(look.pair.muted, 14), maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        Box(Modifier.size(48.dp).clip(CircleShape).clickable(role = Role.Button, onClick = menu)
            .semantics { contentDescription = options }, contentAlignment = Alignment.Center) { Icon(look.colour(look.pair.muted), DOTS_DOWN) }
    }
}

/** The heading of a folded section, with how many are in it (CON-7). */
@Composable
private fun Fold(title: String, count: Int, open: Boolean, toggle: () -> Unit) {
    val look = LocalLook.current
    Row(
        Modifier.fillMaxWidth().clickable(role = Role.Button, onClick = toggle).heightIn(min = 48.dp).padding(horizontal = 14.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically,
    ) {
        BasicText("$title $count", Modifier.weight(1f), style = style(look.pair.text, 16, FontWeight.SemiBold))
        Icon(look.colour(look.pair.muted), if (open) "M5 15l7-7 7 7" else "M5 9l7 7 7-7", size = 20.dp)
    }
}

/** Someone with one thing to do about them: a request sent, or someone blocked. */
@Composable
private fun Answered(name: String, under: String?, act: String, run: () -> Unit) {
    val look = LocalLook.current
    Row(Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 6.dp), horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) {
            BasicText(name, style = style(look.pair.text, 16, FontWeight.SemiBold))
            under?.let { BasicText(it, style = style(look.pair.muted, 14)) }
        }
        LinkWords(act, strong = true, act = run)
    }
}

/** Leaving asks first, under the group's row; a leader with others is told to hand over instead (CON-6). */
@Composable
private fun LeaveAsk(group: Conversation, close: () -> Unit, leave: () -> Unit) {
    val words = LocalWords.current
    val look = LocalLook.current
    Column(Modifier.fillMaxWidth().padding(horizontal = 18.dp).clip(RoundedCornerShape(12.dp)).background(look.colour(look.pair.surface))
        .padding(12.dp)) {
        if (group.role == "leader" && group.memberCount > 1) {
            Hint(words.chat.leaderMustHandOver)
            Button(words.common.close, secondary = true, act = close)
        } else {
            Question(words.chat.leaveQ, if (group.role == "leader") words.chat.lastOneDeletes else words.group.leaveNote,
                words.common.leaveGroup, words.chat.stay, close, leave)
        }
    }
}

@Composable
private fun Menus(gom: Gom, contacts: ContactsHolder, open: OpenMenu, chats: List<Conversation>, around: ContactsAround, leave: (String) -> Unit,
    close: () -> Unit) {
    val words = LocalWords.current
    fun chosen(act: () -> Unit) = {
        close()
        act()
    }
    when (open) {
        OpenMenu.Plus -> Sheet(words.friends.plus, close) {
            Choice(words.friends.addFriend, NavIcons.groupWith.strokes, act = chosen { contacts.open(ContactsPages.ADD) })
            around.newGroup?.let { make -> Choice(words.friends.newGroup, NavIcons.members.strokes, act = chosen { make(null) }) }
        }
        is OpenMenu.Friend -> {
            val friend = contacts.lists?.friends?.firstOrNull { it.gomId == open.gomId } ?: return
            Sheet(words.friends.optionsFor(friend.name), close) {
                Choice(words.chat.message, ActionIcons.message, act = chosen { around.message(friend.gomId) })
                around.call?.let { call -> Choice(words.calls.callShort, ActionIcons.call, act = chosen { call(friend.gomId) }) }
                around.newGroup?.let { make -> Choice(words.chat.groupWith(friend.name), NavIcons.groupWith.strokes, act = chosen { make(friend.gomId) }) }
                Divider()
                Choice(words.common.unfriend, NavIcons.unfriend.strokes, Colours.errText, chosen { contacts.sure = Sure(friend, block = false) })
                Choice(words.common.block, NavIcons.block.strokes, Colours.errText, chosen { contacts.sure = Sure(friend, block = true) })
                Divider()
                }
        }
        is OpenMenu.Group -> {
            val group = chats.firstOrNull { it.id == open.id } ?: return
            Sheet(words.friends.optionsFor(group.title.orEmpty()), close) {
                Choice(words.chat.message, ActionIcons.message, act = chosen { around.open(group.id) })
                around.groupInfo?.let { info -> Choice(words.chat.groupInfo, NavIcons.members.strokes, act = chosen { info(group.id) }) }
                val muted = group.isMuted(System.currentTimeMillis())
                Choice(if (muted) words.common.unmute else words.common.mute, if (muted) ActionIcons.bellOff else ActionIcons.bell, act = chosen {
                    contacts.act(group.id, done = { around.chatsChanged(null) }) {
                        val actions = ChatActions(gom.http)
                        if (muted) actions.unmute(group.id) else actions.mute(group.id, MuteFor.ALWAYS.until(0, ZoneId.systemDefault()))
                    }
                })
                Divider()
                Choice(words.common.leaveGroup, NavIcons.leave.strokes, Colours.errText, chosen { leave(group.id) })
                }
        }
    }
}
