package io.github.quaint666.gom.core.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import io.github.quaint666.gom.core.Failure
import io.github.quaint666.gom.core.Gom
import io.github.quaint666.gom.core.chats.listTime
import io.github.quaint666.gom.core.contacts.Card
import io.github.quaint666.gom.core.contacts.ReportTarget
import io.github.quaint666.gom.core.contacts.Request
import io.github.quaint666.gom.core.number
import io.github.quaint666.gom.core.say
import java.time.ZoneId
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * What lies over every screen of a signed-in member: a person's card, a request's card, the report sheet, the question before
 * unfriending or blocking, and the notice of a request. [version] changes when the chats do, so that an open card is read again;
 * [open] shows a conversation and [message] writes to a friend; [requests] shows the requests waiting.
 */
@Composable
fun ContactOverlays(gom: Gom, contacts: ContactsHolder, version: Any, open: (String) -> Unit, message: (String) -> Unit,
    requests: () -> Unit, call: ((String) -> Unit)? = null) {
    Box(Modifier.fillMaxWidth().safeDrawingPadding(), contentAlignment = Alignment.TopCenter) { NoticeOfFriend(contacts, message, requests) }
    contacts.request?.let { key(it.gomId) { RequestSheet(gom, contacts, it) } }
    contacts.card?.let { key(it) { CardSheet(gom, contacts, it, version, open, message, call) } }
    contacts.sure?.let { sure ->
        val words = LocalWords.current
        val name = sure.friend.name
        Sheet(name, { contacts.sure = null }) {
            Question(if (sure.block) words.common.blockQ(name) else words.common.unfriendQ(name),
                if (sure.block) words.common.blockNote(name, true) else words.common.unfriendNote,
                if (sure.block) words.common.block else words.common.unfriend, words.common.cancel, { contacts.sure = null }) {
                contacts.sure = null
                contacts.act(sure.friend.gomId) {
                    if (sure.block) contacts.api.block(sure.friend.gomId, sure.friend.id) else contacts.api.unfriend(sure.friend.gomId)
                }
            }
        }
    }
    contacts.report?.let { key(it) { ReportSheet(gom, contacts, it) } }
}

/** "X wants to be friends" or "You and X are now friends", once, with what to do about it (FRD-10). */
@Composable
private fun NoticeOfFriend(contacts: ContactsHolder, message: (String) -> Unit, requests: () -> Unit) {
    val notice = contacts.notice ?: return
    val words = LocalWords.current
    val look = LocalLook.current
    LaunchedEffect(notice) {
        delay(notice.stays)
        if (contacts.notice === notice) contacts.notice = null
    }
    Row(
        Modifier.fillMaxWidth().padding(12.dp).clip(RoundedCornerShape(16.dp)).background(look.colour(look.pair.tint))
            .padding(horizontal = 14.dp, vertical = 8.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically,
    ) {
        val text = if (notice is FriendNotice.Friends) words.friends.nowFriends(notice.name) else words.friends.wantsFriend(notice.name)
        BasicText(text, Modifier.weight(1f).semantics { liveRegion = LiveRegionMode.Polite }, style = style(look.pair.tintText, 14))
        LinkWords(if (notice is FriendNotice.Friends) words.chat.message else words.friends.see, strong = true) {
            contacts.notice = null
            if (notice is FriendNotice.Friends) message(notice.gomId) else requests()
        }
    }
}

/** Someone who asked, with the three answers. It can be answered when their card cannot be loaded (FRD-10, 12). */
@Composable
private fun RequestSheet(gom: Gom, contacts: ContactsHolder, from: Request) {
    val words = LocalWords.current
    var card by remember { mutableStateOf<Card?>(null) }
    var failure by remember { mutableStateOf<Failure?>(null) }
    var asking by rememberSaveable { mutableStateOf(false) }
    val close = { contacts.request = null }
    LaunchedEffect(contacts.news) {
        val id = from.id ?: return@LaunchedEffect
        val (read, refused) = withContext(Dispatchers.IO) { contacts.api.card(id) }
        if (read != null) card = read
        failure = refused
    }
    Sheet(words.friends.requestTitle, close) {
        PersonHead(gom, from.name, card?.avatar ?: from.avatar, card?.cover, "@${from.gomId}")
        ErrorBox((contacts.error ?: failure)?.let { words.say(it) })
        card?.let {
            val how = if (it.groups.isEmpty()) words.friends.foundByGomId else words.friends.foundInGroup
            val at = from.at?.let { time -> " · " + listTime(time, System.currentTimeMillis(), ZoneId.systemDefault(), words) }
            Hint(how + at.orEmpty())
            it.about?.let { about -> Lead(about) }
        }
        Hint(words.friends.acceptNote(from.name))
        if (asking) {
            Question(words.common.blockQ(from.name), words.common.blockNote(from.name, false), words.common.block, words.common.no,
                { asking = false }) { contacts.act(from.gomId, done = close) { contacts.api.block(from.gomId, from.id) } }
        } else {
            Button(words.friends.accept) { contacts.accept(from) }
            Button(words.friends.decline, secondary = true) { contacts.decline(from) }
            DangerButton(words.common.block, solid = false) { asking = true }
        }
        Choice(words.common.close, close)
    }
}

/** What a card asks before it does it. */
private enum class CardAsks { NOTHING, UNFRIEND, BLOCK }

/** Someone's card: who they are to you, what you can do, and the groups you are both in (CON-10). */
@Composable
private fun CardSheet(gom: Gom, contacts: ContactsHolder, userId: String, version: Any, open: (String) -> Unit, message: (String) -> Unit,
    call: ((String) -> Unit)?) {
    val words = LocalWords.current
    var card by remember { mutableStateOf<Card?>(null) }
    var failure by remember { mutableStateOf<Failure?>(null) }
    var asks by rememberSaveable { mutableStateOf(CardAsks.NOTHING) }
    val close = contacts::closeCard
    // Read again after an act and when something changed elsewhere (CON-12).
    LaunchedEffect(contacts.news, version) {
        val (read, refused) = withContext(Dispatchers.IO) { contacts.api.card(userId) }
        if (read != null) card = read
        failure = refused
    }
    Sheet(words.chat.accountInfo, close) {
        val shown = card
        if (shown == null) {
            ErrorBox(failure?.let { words.say(it) })
            if (failure == null) Hint(words.common.loading)
        } else {
            PersonHead(gom, shown.name, shown.avatar, shown.cover, shown.gomId?.let { "@$it" })
            ErrorBox((contacts.error ?: failure)?.let { words.say(it) })
            val friends = shown.friend == "friends"
            fun done(what: () -> Failure?) {
                asks = CardAsks.NOTHING
                contacts.act(userId, run = what)
            }
            when {
                shown.deleted -> Hint(words.common.accountDeleted)
                asks == CardAsks.UNFRIEND -> Question(words.common.unfriendQ(shown.name), words.common.unfriendNote, words.common.unfriend,
                    words.common.no, { asks = CardAsks.NOTHING }) { done { contacts.api.unfriend(shown.gomId.orEmpty()) } }
                asks == CardAsks.BLOCK && !shown.blocked -> Question(words.common.blockQ(shown.name),
                    words.common.blockNote(shown.name, friends), words.common.block, words.common.no, { asks = CardAsks.NOTHING }) {
                    done { contacts.api.block(shown.gomId, shown.id) }
                }
                else -> {
                    if (shown.blocked) Button(words.friends.unblock, secondary = true) { done { contacts.api.unblock(shown.id) } }
                    if (friends && shown.gomId != null) RoundActions {
                        RoundAction(ActionIcons.message, words.chat.message, primary = true) { message(shown.gomId) }
                        if (call != null) RoundAction(ActionIcons.call, words.calls.callShort) {
                            close()
                            call(shown.gomId)
                        }
                    }
                    if (shown.friend == "sent") Hint(words.common.requestSent)
                    // Someone who is not a friend is asked through a group you are both in: an id alone finds nobody.
                    val via = shown.groups.firstOrNull()?.id
                    if (!shown.blocked && (shown.friend == "none" || shown.friend == "received")) {
                        if (shown.friend == "received" && shown.gomId != null) {
                            Button(words.common.acceptFriend) { done { contacts.api.accept(shown.gomId) } }
                        } else if (via != null) {
                            Button(if (shown.friend == "received") words.common.acceptFriend else words.common.befriend) {
                                done { contacts.api.askMember(via, shown.id) }
                            }
                        }
                    }
                    if ((friends && shown.gomId != null) || !shown.blocked) NavGroup {
                        if (friends && shown.gomId != null) NavRow(NavIcons.unfriend, words.common.unfriend, danger = true) { asks = CardAsks.UNFRIEND }
                        if (!shown.blocked) NavRow(NavIcons.block, words.common.block, danger = true) { asks = CardAsks.BLOCK }
                    }
                }
            }
            if (!shown.deleted) LinkWords(words.common.report) {
                close()
                contacts.report = ReportTarget(shown.name, canBlock = friends, userId = shown.id)
            }
            shown.about?.let {
                SectionTitle(words.common.about)
                Lead(it)
            }
            if (shown.groups.isNotEmpty()) {
                SectionTitle(words.chat.commonGroups(shown.groups.size))
                for (group in shown.groups) {
                    SettingsRow(group.title, words.common.members(group.members)) {
                        close()
                        open(group.id)
                    }
                }
            }
        }
        Choice(words.common.close, close)
    }
}

/** A report to the owner: a note, and for a friend "also block", off until ticked (RPT-1, 4). */
@Composable
private fun ReportSheet(gom: Gom, contacts: ContactsHolder, target: ReportTarget) {
    val words = LocalWords.current
    val look = LocalLook.current
    val note = rememberTextFieldState()
    var block by rememberSaveable { mutableStateOf(false) }
    var sent by remember { mutableStateOf(false) }
    var sending by remember { mutableStateOf(false) }
    var failure by remember { mutableStateOf<Failure?>(null) }
    val scope = rememberCoroutineScope()
    val most = remember(gom) { gom.client.kept()?.limits?.number("reportNoteChars") ?: 0 }
    val close = { contacts.report = null }
    Sheet(words.report.title(target.name), close) {
        BasicText(words.report.title(target.name), style = style(look.pair.text, 18, FontWeight.SemiBold))
        ErrorBox(failure?.let { words.say(it) })
        if (sent) {
            Lead(words.report.sent)
            Button(words.common.close, act = close)
        } else {
            Hint(words.report.note)
            // Said before sending: the owner can then read an encrypted message's words (E2E-79).
            if (target.messageId != null) Hint(if (target.sealed != null) words.report.wordsOnly else words.report.copyNote)
            Field(words.report.what, note, ContentType("note"), KeyboardType.Text, most = most.takeIf { it > 0 }, lines = 3)
            if (target.canBlock) Tick(words.report.block(target.name), block) { block = it }
            Button(words.report.send, enabled = !sending) {
                sending = true
                scope.launch {
                    failure = withContext(Dispatchers.IO) {
                        // The key of this one message, so that the owner can read it and nothing else (E2E-52).
                        val key = target.sealed?.let { sealed ->
                            val me = gom.account.keptMe()?.id
                            val chat = target.conversationId
                            if (me == null || chat == null) null
                            else gom.e2e?.reportKey(me, chat, sealed.sender, sealed.clientId, sealed.envelope)
                        }
                        contacts.api.report(target, note.text.toString(), block, key)
                    }
                    sending = false
                    if (failure == null) {
                        sent = true
                        if (block) contacts.changed()
                    }
                }
            }
            Button(words.common.cancel, secondary = true, act = close)
        }
    }
}
