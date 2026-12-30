package io.github.quaint666.gom.core.screens

import android.content.ClipData
import android.content.Intent
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.ClipEntry
import androidx.compose.ui.platform.LocalClipboard
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import io.github.quaint666.gom.core.Gom
import io.github.quaint666.gom.core.Me
import io.github.quaint666.gom.core.chats.Person
import io.github.quaint666.gom.core.chats.listTime
import io.github.quaint666.gom.core.contacts.Card
import io.github.quaint666.gom.core.say
import java.time.ZoneId
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** One page of Contacts over the list (CON-3): adding a friend, the requests waiting, or a friend. */
@Composable
internal fun ContactsPage(gom: Gom, contacts: ContactsHolder, page: String, around: ContactsAround) {
    val words = LocalWords.current
    val friend = ContactsPages.friendOf(page)?.let { id -> contacts.lists?.friends?.firstOrNull { it.gomId == id } }
    val title = when {
        page == ContactsPages.ADD -> words.friends.addFriend
        page == ContactsPages.REQUESTS -> words.friends.incoming
        else -> friend?.name ?: words.friends.title
    }
    SettingsPage(title, { contacts.open(ContactsPages.LIST) }, words.common.back) {
        ErrorBox(contacts.error?.let { words.say(it) })
        when {
            page == ContactsPages.ADD -> AddFriend(gom, contacts)
            page == ContactsPages.REQUESTS -> Requests(gom, contacts)
            friend != null -> FriendPage(gom, contacts, friend, around)
            else -> Hint(words.common.loading)
        }
    }
}

/** Asking by Gom ID, and your own link to copy or send (CON-7, CON-11). */
@Composable
private fun AddFriend(gom: Gom, contacts: ContactsHolder) {
    val words = LocalWords.current
    val clipboard = LocalClipboard.current
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var copied by remember { mutableStateOf(false) }
    // Who is signed in as the phone keeps it: the link names their ID.
    val me by produceState<Me?>(null) { value = withContext(Dispatchers.IO) { gom.account.keptMe() } }
    val look = LocalLook.current
    AddCard {
        Field(words.friends.byGomId, contacts.friendId, ContentType.Username, KeyboardType.Email, prefix = "@", onDone = contacts::ask,
            trailing = { FieldAct(ActionIcons.message, words.friends.sendRequest, contacts::ask) })
        contacts.status?.let {
            Lead(if (it.friends) words.friends.alreadyFriends(contacts.statusFor) else words.friends.requestSentTo(contacts.statusFor))
        }
    }
    val mine = me ?: return
    val link = "${gom.origin}/add/${mine.gomId}"
    AddCard {
        BasicText(words.friends.myLink, style = style(look.pair.text, 14, FontWeight.SemiBold))
        val shape = RoundedCornerShape(8.dp)
        Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).clip(shape).border(1.dp, look.colour(look.pair.edge), shape).padding(start = 14.dp),
            verticalAlignment = Alignment.CenterVertically) {
            BasicText(link, Modifier.weight(1f), style = style(look.pair.text, 16), maxLines = 1, overflow = TextOverflow.Ellipsis)
            FieldAct(ActionIcons.copy, words.friends.copyLink) {
                scope.launch {
                    clipboard.setClipEntry(ClipEntry(ClipData.newPlainText(null, link)))
                    copied = true
                }
            }
            // The phone's own way to send it (CON-11).
            FieldAct(ActionIcons.share, words.calls.share) {
                val send = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, link)
                context.startActivity(Intent.createChooser(send, null))
            }
        }
        Hint(words.friends.myLinkNote)
        if (copied) Hint(words.friends.copied)
    }
}

@Composable
private fun AddCard(content: @Composable ColumnScope.() -> Unit) {
    val look = LocalLook.current
    val card = RoundedCornerShape(16.dp)
    Column(Modifier.fillMaxWidth().clip(card).background(look.colour(look.pair.surface)).border(1.dp, look.colour(look.pair.border), card).padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp), content = content)
}

/** A picture in or beside a field that does something with what is in it. */
@Composable
private fun FieldAct(strokes: Array<out String>, label: String, act: () -> Unit) {
    val look = LocalLook.current
    Box(Modifier.size(44.dp).clip(CircleShape).clickable(role = Role.Button, onClick = act).semantics { contentDescription = label },
        contentAlignment = Alignment.Center) { Icon(look.colour(look.pair.text), *strokes, size = 20.dp) }
}

/** Who asked, each with accept and decline; a tap on the name opens their card (FRD-10). */
@Composable
private fun Requests(gom: Gom, contacts: ContactsHolder) {
    val words = LocalWords.current
    val look = LocalLook.current
    val incoming = contacts.lists?.incoming.orEmpty()
    if (incoming.isEmpty()) Hint(words.friends.noRequests)
    for (request in incoming) {
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(Modifier.fillMaxWidth().clickable(role = Role.Button) { contacts.error = null; contacts.request = request },
                horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                Avatar(request.name, request.avatar, gom.pictures, 48.dp)
                Column {
                    BasicText(request.name, style = style(look.pair.text, 16, FontWeight.SemiBold))
                    val at = request.at?.let { " · " + listTime(it, System.currentTimeMillis(), ZoneId.systemDefault(), words) }
                    BasicText("@${request.gomId}${at.orEmpty()}", style = style(look.pair.muted, 14))
                }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Box(Modifier.weight(1f)) { Button(words.friends.accept) { contacts.accept(request) } }
                Box(Modifier.weight(1f)) { Button(words.friends.decline, secondary = true) { contacts.decline(request) } }
            }
        }
    }
}

/** A friend: cover, picture, name, ID and what they say, a way to write, and apart from it the two that end things (CON-3). */
@Composable
private fun FriendPage(gom: Gom, contacts: ContactsHolder, friend: Person, around: ContactsAround) {
    val words = LocalWords.current
    // Read again when something changed elsewhere; what is shown stays meanwhile (CON-12).
    var card by remember(friend.gomId) { mutableStateOf(contacts.seen[friend.id]) }
    LaunchedEffect(friend.id, contacts.news) {
        withContext(Dispatchers.IO) { contacts.api.card(friend.id).first }?.let {
            card = it
            contacts.seen[friend.id] = it
        }
    }
    PersonHead(gom, friend.name, card?.avatar ?: friend.avatar, card?.cover, "@${friend.gomId}", page = true)
    card?.about?.let { Lead(it, centred = true) }
    RoundActions {
        RoundAction(ActionIcons.message, words.chat.message, primary = true) { around.message(friend.gomId) }
        around.call?.let { call -> RoundAction(ActionIcons.call, words.calls.callShort) { call(friend.gomId) } }
    }
    NavGroup {
        NavRow(NavIcons.unfriend, words.common.unfriend, danger = true) { contacts.sure = Sure(friend, block = false) }
        NavRow(NavIcons.block, words.common.block, danger = true) { contacts.sure = Sure(friend, block = true) }
    }
}

/** The cover (a plain band where there is none), the picture, the name and what is under it. On a friend's own [page] the cover
 *  is tall and the picture stands over its lower edge. */
@Composable
internal fun PersonHead(gom: Gom, name: String, avatar: String?, cover: String?, under: String?, page: Boolean = false,
    /** The size of a card's picture, which stands beside the name and over the cover's lower edge. */
    picture: Dp = 88.dp) {
    val look = LocalLook.current
    val covered by produceState(cover?.let(gom.pictures::held), cover) {
        value = cover?.let { withContext(Dispatchers.IO) { gom.pictures.load(it, "covers") } }
    }
    Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(8.dp)) {
        val words = LocalWords.current.chat
        val large = avatar?.let { LargePicture(it, name) }
        val band: @Composable () -> Unit = {
            val shape = if (page) RoundedCornerShape(bottomStart = 16.dp, bottomEnd = 16.dp) else RoundedCornerShape(12.dp)
            Box(Modifier.fillMaxWidth().height(if (page) 220.dp else 120.dp).clip(shape).background(look.colour(look.pair.tint))
                .opensLarge(cover?.let { LargePicture(it, name, cover = true) }, words.viewCover)) {
                covered?.let { Image(it.asImageBitmap(), null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop) }
            }
        }
        if (page) {
            Box(Modifier.reaching(PAGE_PADDING).fillMaxWidth().height(270.dp)) {
                band()
                Box(Modifier.align(Alignment.BottomCenter).size(100.dp).clip(CircleShape).background(look.colour(look.pair.surface))
                    .opensLarge(large, words.viewAvatar), contentAlignment = Alignment.Center) {
                    Avatar(name, avatar, gom.pictures, 92.dp)
                }
            }
            BasicText(name, Modifier.semantics { heading() }, style = style(look.pair.text, 20, FontWeight.Bold, TextAlign.Center))
            under?.let { BasicText(it, style = style(look.pair.muted, 14, align = TextAlign.Center)) }
        } else Column(Modifier.fillMaxWidth()) {
            band()
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                // The picture reaches up over the cover, ringed in the card's colour (`.pf-who`).
                Box(Modifier.reaching(if (picture < 80.dp) 24.dp else 28.dp).size(picture).clip(CircleShape)
                    .background(look.colour(look.pair.surface)).opensLarge(large, words.viewAvatar), contentAlignment = Alignment.Center) {
                    Avatar(name, avatar, gom.pictures, picture - 8.dp)
                }
                Column(Modifier.weight(1f).padding(top = 8.dp)) {
                    BasicText(name, Modifier.semantics { heading() }, style = style(look.pair.text, 19, FontWeight.Bold))
                    under?.let { BasicText(it, style = style(look.pair.muted, 14)) }
                }
            }
        }
    }
}

/** What a page keeps round its content (`SettingsPage`). */
private val PAGE_PADDING = 16.dp

/** Draws [by] higher, and takes that much less room. */
private fun Modifier.reaching(by: Dp) = layout { measurable, constraints ->
    val placed = measurable.measure(constraints)
    val up = by.roundToPx()
    layout(placed.width, placed.height - up) { placed.place(0, -up) }
}
