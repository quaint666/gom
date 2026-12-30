package io.github.quaint666.gom.core.screens

import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.runtime.Composable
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
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Popup
import androidx.compose.ui.window.PopupProperties
import androidx.compose.ui.zIndex
import io.github.quaint666.gom.core.Doors
import io.github.quaint666.gom.core.Gom
import io.github.quaint666.gom.core.Me
import io.github.quaint666.gom.core.chats.ChatActions
import io.github.quaint666.gom.core.chats.Conversation
import io.github.quaint666.gom.core.chats.Person
import io.github.quaint666.gom.core.groups.Banned
import io.github.quaint666.gom.core.groups.GroupsApi
import io.github.quaint666.gom.core.groups.Member
import io.github.quaint666.gom.core.groups.Waiting
import io.github.quaint666.gom.core.number
import io.github.quaint666.gom.core.settings.SettingsApi
import io.github.quaint666.gom.core.text
import io.github.quaint666.gom.shared.Colours
import java.time.ZoneId
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject

/** How many members the information shows before "see all" (GRP-19). */

/** The inner views of the information. */
private const val MEMBERS = "members"
private const val MANAGE = "manage"
private const val DISAPPEAR = "disappear"
private const val MEDIA = "media"
private const val SAFETY = "safety"

/** The dialogs; the ones about a member are followed by ":" and their id. */
private const val RENAME = "rename"
private const val ADD = "add"
private const val MUTE = "mute"
private const val LOOK = "look"
private const val LEAVE = "leave"
private const val END = "end"
private const val BLOCK = "block"
private const val MEMBER = "member"
private const val REMOVE = "remove"
private const val HAND_OVER = "handOver"

/**
 * A conversation's information, a screen over it (MSG-58, GRP-21): for a group its members and what each may do to it, for a
 * one-to-one chat the other person; for both the pins, the pictures and files, and its colours. [report] is of the group, by its
 * name (RPT-1). Back goes from an inner view to it, then to the conversation. [news] counts what the server
 * said changed, so that what is open follows others (GRP-22); [reload] fetches the chat list again (it blocks). A group left,
 * ended or taken away leaves the list, and the caller then closes this.
 */
@Composable
fun ChatInfo(gom: Gom, me: Me, chat: Conversation, shown: OpenThread, news: Int, now: Long, reload: () -> Unit,
    report: (String) -> Unit, close: () -> Unit,
    person: (String) -> Unit, search: () -> Unit,
    /** A group's small card over the conversation (GRP-19), with the same dialogs; [full] goes on to the information at a view. */
    card: Boolean = false, full: (String?) -> Unit = {},
    /** The view the information opens at. */
    start: String? = null) {
    val words = LocalWords.current
    val api = remember(gom) { GroupsApi(gom.http) }
    val actions = remember(gom) { ChatActions(gom.http) }
    val limits = remember(gom) { gom.client.kept()?.limits.orEmpty() }
    var view by rememberSaveable(chat.id) { mutableStateOf(start) }
    var dialog by rememberSaveable(chat.id) { mutableStateOf<String?>(null) }
    var members by remember(chat.id) { mutableStateOf(shown.members.takeIf { it.isNotEmpty() }) }
    var waiting by remember(chat.id) { mutableStateOf(emptyList<Waiting>()) }
    var banned by remember(chat.id) { mutableStateOf(emptyList<Banned>()) }
    var done by remember(chat.id) { mutableIntStateOf(0) }
    var asked by rememberSaveable(chat.id) { mutableStateOf(false) }
    val sending = rememberSending()
    // Kept with the open chat, so that they are still there the next time this is opened.
    val safety = remember(shown) { shown.safety(gom, chat) }
    val theirs = remember(shown) { shown.theirs(gom, chat) }
    val scope = rememberCoroutineScope()
    LaunchedEffect(chat.id, news) {
        withContext(Dispatchers.IO) {
            safety.load()
            theirs.load()
        }
    }

    val media = rememberMedia(gom, me.id, chat, view == MEDIA)
    // The pins may not have been asked for yet, where the screen was turned with the information open.
    LaunchedEffect(shown) { withContext(Dispatchers.IO) { shown.loadPins() } }
    /** Back in the conversation, at [message]. */
    fun show(message: String) {
        shown.sought = message
        close()
    }

    val role = members?.firstOrNull { it.isMe }?.role ?: chat.role
    val leads = chat.group && role == "leader"
    val edits = leads || (chat.group && role == "deputy")

    LaunchedEffect(chat.id, news, done, edits) {
        if (!chat.group) return@LaunchedEffect
        withContext(Dispatchers.IO) { api.members(chat.id) }?.let { members = it }
        if (edits) {
            withContext(Dispatchers.IO) { api.waiting(chat.id) to api.banned(chat.id) }.let { (asks, bans) ->
                asks?.let { waiting = it }
                bans?.let { banned = it }
            }
        }
    }
    // What others changed closes what no longer applies (GRP-22): a role lost, or the member a dialog is about gone.
    LaunchedEffect(members, edits) {
        val all = members ?: return@LaunchedEffect
        val about = dialog?.substringAfter(':', "").orEmpty()
        if (about.isNotEmpty() && all.none { it.id == about }) dialog = null
        if (!edits) {
            if (view == MANAGE) view = null
            if (dialog == RENAME || dialog == END) dialog = null
        }
    }

    fun open(which: String?) {
        sending.failure = null
        dialog = which
    }

    fun change(request: () -> Doors.Answered, then: (JSONObject) -> Unit = {}) =
        sending.send({ request().also { if (it is Doors.Answered.Ok) reload() } }, stay = true) {
            done++
            then(it.body)
        }

    // A leader acts on anyone else; a deputy only on plain members (GRP-4).
    @Composable
    fun row(member: Member) = MemberRow(member, gom, open = { person(member.id) },
        manage = if (!member.isMe && (leads || (edits && member.role == "member"))) ({ open("$MEMBER:${member.id}") }) else null)

    fun takeBack(user: String) {
        asked = false
        change({ api.decline(chat.id, user) })
    }
    // In a group with keys, whoever this person adds or approves is listed in the same act (E2E-83).
    fun letIn(request: () -> Doors.Answered): Doors.Answered = gom.e2e?.adding(chat.id, request) ?: request()

    fun back() {
        sending.failure = null
        if (view != null) view = null else close()
    }
    BackHandler { if (dialog != null) open(null) else back() }

    Box(Modifier.fillMaxSize()) {
        var note by remember { mutableStateOf<String?>(null) }
        // Asked for before the page: what it asks before saving stands in a sheet, drawn over the page.
        val files = rememberFiles(gom.player, gom.attachments) { note = it }
        val reported = titleOf(chat)
        if (card) Sheet(words.chat.info, close) {
            if (dialog == null) ErrorBox(sending.failure?.let { words.sayGroup(it, limits) })
            GroupCard(chat, gom, members.orEmpty(), edits, waiting.size,
                face = { GroupFace(chat, gom, edits, sending, limits, ::change) },
                rename = { open(RENAME) }, add = { open(ADD) }, person = person, members = { full(MEMBERS) }, manage = { full(MANAGE) },
                report = { close(); report(reported) }, leave = { open(LEAVE) })
        }
        // The page stands on the surface colour, down behind the navigation bar, as the pages' information does (`.info-sheet`).
        else Box(Modifier.zIndex(-1f).statusBarsPadding().background(LocalLook.current.colour(LocalLook.current.pair.surface)).safeDrawingPadding()) {
            val title = when (view) {
                MEMBERS -> words.chat.membersHeading
                MANAGE -> words.chat.manageGroup
                DISAPPEAR -> words.chat.disappear
                MEDIA -> words.chat.mediaRow
                SAFETY -> words.safety.title
                else -> words.chat.infoTitle
            }
            BackPage(title, ::back) {
                if (dialog == null) ErrorBox(sending.failure?.let { words.sayGroup(it, limits) })
                when (view) {
                    MEMBERS -> {
                        NavGroup { NavRow(NavIcons.members, words.chat.addPeople) { open(ADD) } }
                        if (asked) Hint(words.group.askedApproval)
                        if (!edits) OwnRequests(api, chat.id, news, done, sending.busy) { user -> takeBack(user) }
                        if (members == null) Hint(words.common.loading)
                        for (member in members.orEmpty()) row(member)
                    }
                    MANAGE -> {
                        if (leads) Toggle(words.group.approvalSwitch, chat.joinApproval) { on -> change({ api.approval(chat.id, on) }) }
                        if (waiting.isEmpty() && banned.isEmpty()) Hint(words.chat.manageEmpty)
                        if (waiting.isNotEmpty()) SectionTitle(words.group.waiting)
                        for (one in waiting) {
                            PersonLine(one.name, words.group.wantsToAdd(one.askedBy)) {
                                SmallButton(words.group.approve, primary = true, named = "${words.group.approve} ${one.name}") {
                                    change({ letIn { api.approve(chat.id, one.id) } })
                                }
                                SmallButton(words.group.decline, named = "${words.group.decline} ${one.name}") { change({ api.decline(chat.id, one.id) }) }
                            }
                        }
                        if (banned.isNotEmpty()) SectionTitle(words.group.banned)
                        for (one in banned) {
                            PersonLine(one.name, null) {
                                if (leads) SmallButton(words.group.unban, named = "${words.group.unban} ${one.name}") { change({ api.unban(chat.id, one.id) }) }
                            }
                        }
                        if (leads) Choice(words.group.disband, danger = Colours.errText) { open(END) }
                    }
                    MEDIA -> {
                        note?.let { Hint(it) }
                        MediaLists(media, gom, me.id, files)
                    }
                    SAFETY -> if (chat.group) {
                        MemberSafetyView(theirs.people, members.orEmpty(),
                            mark = { person, number -> scope.launch(Dispatchers.IO) { theirs.mark(person, number) } },
                            take = { person, number -> scope.launch(Dispatchers.IO) { theirs.take(person, number) } })
                    } else {
                        safety.now?.let { shown ->
                            SafetyView(titleOf(chat), shown) { number -> scope.launch(Dispatchers.IO) { safety.mark(number) } }
                        }
                    }
                    DISAPPEAR -> Disappearing(chat, edits || chat.kind == "direct", limits["disappearChoices"]) { seconds ->
                        change({ api.disappear(chat.id, seconds) })
                    }
                    else -> {
                        val name = titleOf(chat)
                        Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.TopCenter) {
                            GroupFace(chat, gom, edits, sending, limits, ::change)
                            if (chat.group && edits) Box(
                                Modifier.align(Alignment.TopEnd).size(44.dp).clip(CircleShape).clickable(role = Role.Button) { open(RENAME) }
                                    .semantics { contentDescription = words.chat.renameGroup },
                                contentAlignment = Alignment.Center,
                            ) { Icon(LocalLook.current.colour(LocalLook.current.pair.text), *PENCIL_STROKES, size = 20.dp) }
                        }
                        Title(name)
                        if (chat.group) Hint(words.common.members(chat.memberCount), centred = true)
                        else chat.peerGomId?.let { Hint("@$it", centred = true) }
                        RoundActions {
                            RoundAction(ActionIcons.search, words.chat.searchMessages) { search() }
                            if (chat.isMuted(now)) RoundAction(ActionIcons.bellOff, words.common.unmute) { change({ answered(actions.unmute(chat.id)) }) }
                            else RoundAction(ActionIcons.bell, words.common.mute) { open(MUTE) }
                            if (!chat.announcements) RoundAction(ActionIcons.look, words.chat.look) { open(LOOK) }
                        }
                        PinRows(shown.pins, me.id, now, ::show)
                        NavGroup {
                            if (chat.group) NavRow(NavIcons.members, words.chat.membersHeading, value = chat.memberCount.toString()) { view = MEMBERS }
                            NavRow(NavIcons.media, words.chat.mediaRow) { view = MEDIA }
                            safety.now?.let { shown ->
                                NavRow(NavIcons.safety, words.safety.title, value = if (shown.verified) words.safety.verified else null) { view = SAFETY }
                            }
                            if (theirs.people.isNotEmpty()) NavRow(NavIcons.safety, words.safety.title) { view = SAFETY }
                            if (!chat.announcements) {
                                NavRow(NavIcons.disappear, words.chat.disappear, value = lasts(chat.disappearSeconds)) { view = DISAPPEAR }
                            }
                            if (edits) {
                                NavRow(NavIcons.manage, words.chat.manageGroup, value = waiting.size.takeIf { it > 0 }?.let(words.chat::waitingCount)) { view = MANAGE }
                            }
                            if (chat.group) NavRow(NavIcons.report, words.common.report) { report(name) }
                            if (chat.group) NavRow(NavIcons.leave, words.common.leaveGroup, danger = true) { open(LEAVE) }
                            if (chat.kind == "direct" && chat.peerId != null) NavRow(NavIcons.block, words.common.block, danger = true) { open(BLOCK) }
                        }
                    }
                }
            }
        }

        MediaViewer(media, gom, me.id, files, ::show)

        val which = dialog?.substringBefore(':')
        val member = members?.firstOrNull { it.id == dialog?.substringAfter(':', "") }
        val error = sending.failure?.let { words.sayGroup(it, limits) }
        // Each dialog closes once the server has said yes; a refusal stays in it, with what was typed.
        val closed: (JSONObject) -> Unit = { dialog = null }
        when {
            which == RENAME -> Sheet(words.chat.renameGroup, { open(null) }) {
                LookTitle(words.chat.renameGroup) { open(null) }
                ErrorBox(error)
                val typed = rememberSaveable(saver = TextFieldState.Saver) { TextFieldState(chat.title.orEmpty()) }
                Field(words.group.name, typed, ContentType.PersonFullName, KeyboardType.Text, most = limits.number("nameChars").takeIf { it > 0 })
                val wanted = typed.text.toString().trim()
                ButtonRow(end = true) {
                    Fit { Button(words.common.cancel, secondary = true) { open(null) } }
                    Fit {
                        Button(words.settings.saveName, enabled = !sending.busy && wanted.isNotEmpty() && wanted != chat.title) {
                            change({ api.rename(chat.id, wanted) }, closed)
                        }
                    }
                }
            }
            which == ADD -> AddPeople(gom, api, chat, members.orEmpty(), error, sending.busy, { open(null) }) { picked ->
                asked = false
                var pending = false
                change({
                    letIn {
                        var last: Doors.Answered = Doors.Answered.Ok(JSONObject())
                        for (gomId in picked) {
                            val answer = api.add(chat.id, gomId)
                            last = answer
                            if (answer !is Doors.Answered.Ok) break
                            if (answer.body.text("status") == "pending") pending = true
                        }
                        last
                    }
                }) {
                    asked = pending
                    dialog = null
                }
            }
            which == LOOK && !chat.announcements -> LookSheet(chat, error, sending.busy, { open(null) }) { own, palette, pattern ->
                change({ answered(actions.look(chat.id, own, palette, pattern)) }, closed)
            }
            which == MUTE -> Sheet(words.common.mute, { open(null) }, menu = true) {
                LookTitle(words.common.mute) { open(null) }
                ErrorBox(error)
                for ((length, label) in muteLengths()) {
                    Choice(label) { change({ answered(actions.mute(chat.id, length.until(now, ZoneId.systemDefault()))) }, closed) }
                }
            }
            which == LEAVE -> Sheet(words.common.leaveGroup, { open(null) }) {
                // A leader with others in the group hands over first: there is nothing to confirm.
                val handOver = leads && chat.memberCount > 1
                LookTitle(if (handOver) words.common.leaveGroup else words.chat.leaveQ) { open(null) }
                ErrorBox(error)
                if (handOver) {
                    Hint(words.chat.leaderMustHandOver)
                    ButtonRow(end = true) { Fit { Button(words.common.close) { open(null) } } }
                } else {
                    Sure(if (leads) words.chat.lastOneDeletes else words.group.leaveNote, words.common.leaveGroup, words.chat.stay,
                        sending.busy, { open(null) }) { change({ api.leave(chat.id) }, closed) }
                }
            }
            which == END -> Sheet(words.group.disband, { open(null) }) {
                LookTitle(words.group.disbandQ) { open(null) }
                ErrorBox(error)
                Sure(words.group.disbandNote, words.group.disband, words.common.cancel, sending.busy, { open(null) }) {
                    change({ api.end(chat.id) }, closed)
                }
            }
            which == BLOCK -> Sheet(words.common.block, { open(null) }) {
                val name = titleOf(chat)
                LookTitle(words.common.blockQ(name)) { open(null) }
                ErrorBox(error)
                Sure(words.common.blockNote(name, chat.peerGomId != null), words.common.block,
                    words.common.cancel, sending.busy, { open(null) }) { change({ answered(actions.block(chat.peerId.orEmpty())) }, closed) }
            }
            member == null -> {}
            which == MEMBER -> Sheet(member.name, { open(null) }, menu = true) {
                ErrorBox(error)
                Named(member.name, member.gomId?.let { "@$it" })
                if (!member.friend) {
                    if (member.request == "sent") Hint(words.common.requestSent)
                    else Choice(if (member.request == "received") words.common.acceptFriend else words.common.befriend) {
                        change({ api.befriend(chat.id, member.id) })
                    }
                }
                // A leader acts on anyone else; a deputy only on plain members (GRP-4).
                if (leads && member.role == "member") Choice(words.group.makeDeputy) { change({ api.deputy(chat.id, member.id, true) }, closed) }
                if (leads && member.role == "deputy") Choice(words.group.dropDeputy) { change({ api.deputy(chat.id, member.id, false) }, closed) }
                if (leads) Choice(words.group.handOver) { open("$HAND_OVER:${member.id}") }
                if (leads || (edits && member.role == "member")) {
                    Choice(words.group.remove, danger = Colours.errText) { open("$REMOVE:${member.id}") }
                }
            }
            which == REMOVE && (leads || (edits && member.role == "member")) -> Sheet(words.group.remove, { open(null) }) {
                LookTitle(words.group.removeQ(member.name)) { open(null) }
                ErrorBox(error)
                var ban by rememberSaveable(member.id) { mutableStateOf(false) }
                Hint(words.group.removeNote(member.name))
                Tick(words.group.ban, ban) { ban = it }
                Sure(null, words.group.remove, words.common.cancel,
                    sending.busy, { open(null) }) { change({ api.remove(chat.id, member.id, ban) }, closed) }
            }
            which == HAND_OVER && leads -> Sheet(words.group.handOver, { open(null) }) {
                LookTitle(words.group.handOverQ(member.name)) { open(null) }
                ErrorBox(error)
                Sure(words.group.handOverNote, words.group.handOverYes, words.common.cancel,
                    sending.busy, { open(null) }, danger = false) { change({ api.handOver(chat.id, member.id) }, closed) }
            }
        }
    }
}

/** A [ChatActions] answer as [Sending] takes one. */
private fun answered(refused: io.github.quaint666.gom.core.Failure?): Doors.Answered =
    if (refused == null) Doors.Answered.Ok(JSONObject()) else Doors.Answered.Refused(refused)

@Composable
private fun lasts(seconds: Long?): String {
    val words = LocalWords.current.chat
    return if (seconds == null) words.disappearOffChoice else words.lasts(seconds.toInt())
}

/** A chat's picture, looked at large by a tap, and for who may change a group's, the camera on it. */
@Composable
private fun GroupFace(chat: Conversation, gom: Gom, edits: Boolean, sending: Sending, limits: Map<String, Any>,
    change: (() -> Doors.Answered) -> Unit) {
    val large = chat.avatar?.takeUnless { chat.announcements }?.let { LargePicture(it, titleOf(chat)) }
    Box {
        Box(Modifier.clip(CircleShape).opensLarge(large, LocalWords.current.chat.viewAvatar)) { Avatar(chat, gom.pictures, 72.dp) }
        if (chat.group && edits) GroupPicture(gom, chat, sending, limits.number("imageBytes"), Modifier.align(Alignment.BottomEnd)) { request ->
            change(request)
        }
    }
}

/** What happens, and the way out beside the act, as the pages' dialogs end. */
@Composable
private fun Sure(note: String?, yes: String, no: String, busy: Boolean, close: () -> Unit, danger: Boolean = true, confirmed: () -> Unit) {
    note?.let { Hint(it) }
    ButtonRow(end = true) {
        Fit { Button(no, secondary = true, act = close) }
        Fit {
            if (danger) DangerButton(yes, solid = true, enabled = !busy, act = confirmed)
            else Button(yes, enabled = !busy, act = confirmed)
        }
    }
}

/** A person's name with a line under it. */
@Composable
private fun Named(name: String, under: String?) {
    val look = LocalLook.current
    Column {
        BasicText(name, style = style(look.pair.text, 16, FontWeight.SemiBold), maxLines = 1, overflow = TextOverflow.Ellipsis)
        under?.let { BasicText(it, style = style(look.pair.muted, 14)) }
    }
}

/** A person in a list, with what may be done about them as buttons at the end of the line (UX-41). */
@Composable
private fun PersonLine(name: String, under: String?, buttons: @Composable RowScope.() -> Unit) {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.weight(1f)) { Named(name, under) }
        buttons()
    }
}

/**
 * One member; a tap on anyone but yourself opens their card (CON-10), and "⋯", where there is [manage], what you may do with them.
 * A Gom ID shows for friends only (GRP-2).
 */
@Composable
private fun MemberRow(member: Member, gom: Gom, open: () -> Unit, manage: (() -> Unit)?) {
    val words = LocalWords.current
    val tag = when (member.role) {
        "leader" -> words.common.leader
        "deputy" -> words.common.deputy
        else -> null
    }
    val look = LocalLook.current
    Column {
    Row(
        Modifier.fillMaxWidth().heightIn(min = 60.dp)
            .then(if (member.isMe) Modifier else Modifier.clickable(role = Role.Button, onClick = open)),
        horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically,
    ) {
        Avatar(member.name, member.avatar, gom.pictures, 40.dp)
        Column(Modifier.weight(1f)) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                BasicText(if (member.isMe) member.name + words.chat.youSuffix else member.name, Modifier.weight(1f, fill = false),
                    style = style(look.pair.text, 16, FontWeight.SemiBold), maxLines = 1, overflow = TextOverflow.Ellipsis)
                tag?.let {
                    BasicText(it, Modifier.clip(RoundedCornerShape(8.dp)).background(look.colour(look.pair.tint)).padding(horizontal = 8.dp),
                        style = style(look.pair.tintText, 12, FontWeight.SemiBold))
                }
            }
            member.gomId?.let { BasicText("@$it", style = style(look.pair.muted, 14)) }
        }
        if (manage != null) {
            val label = words.group.manage(member.name)
            Box(Modifier.size(48.dp).clip(CircleShape).clickable(role = Role.Button, onClick = manage)
                .semantics { contentDescription = label }, contentAlignment = Alignment.Center) {
                Icon(LocalLook.current.colour(LocalLook.current.pair.muted), "M5 12h.01M12 12h.01M19 12h.01")
            }
        }
    }
    Box(Modifier.fillMaxWidth().height(1.dp).background(look.colour(look.pair.border)))
    }
}

/** The group's picture, chosen through Android's own picker or removed (GRP-12). */
@Composable
private fun GroupPicture(gom: Gom, chat: Conversation, sending: Sending, imageBytes: Int, modifier: Modifier,
    run: (() -> Doors.Answered) -> Unit) {
    val words = LocalWords.current
    val context = LocalContext.current.applicationContext
    val api = remember(gom) { SettingsApi(gom.http) }
    val path = "/api/conversations/${chat.id.filter { it.isLetterOrDigit() || it == '-' }}/avatar"
    val cropped = rememberCropping(ratio = 1f) { uri, crop ->
        val most = imageBytes.takeIf { it > 0 } ?: MOST_PICTURE_BYTES
        run { api.setPictureAt(path + crop?.query().orEmpty(), context.contentResolver.getType(uri), { context.contentResolver.openInputStream(uri) }, most) }
    }
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri: Uri? -> uri?.let(cropped) }
    val look = LocalLook.current
    var asked by remember { mutableStateOf(false) }
    val label = if (chat.avatar == null) words.settings.choosePicture else words.settings.changePicture
    fun pick() {
        if (!sending.busy) picker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly))
    }
    Box(modifier.size(32.dp).clip(CircleShape).background(look.colour(look.pair.btn))
        .clickable(role = Role.Button) { if (chat.avatar == null) pick() else asked = true }.semantics { contentDescription = label },
        contentAlignment = Alignment.Center) { Icon(look.colour(Colours.onBtn), *CAMERA_STROKES, size = 16.dp) }
    if (asked) Popup(alignment = Alignment.TopStart, onDismissRequest = { asked = false }, properties = PopupProperties(focusable = true)) {
        Column(Modifier.width(240.dp).clip(RoundedCornerShape(12.dp)).background(look.colour(look.pair.surface)).padding(8.dp)) {
            LinkWords(words.settings.changePicture) { asked = false; pick() }
            LinkWords(words.settings.removePicture) { asked = false; run { api.removePictureAt(path) } }
        }
    }
}

/** Adding people: only your own friends who are not in it yet (GRP-3). */
@Composable
private fun AddPeople(gom: Gom, api: GroupsApi, chat: Conversation, members: List<Member>, error: String?, busy: Boolean,
    close: () -> Unit, add: (List<String>) -> Unit) {
    val words = LocalWords.current
    val search = rememberTextFieldState()
    var picked by rememberSaveable(chat.id) { mutableStateOf(emptyList<String>()) }
    var friends by remember { mutableStateOf<List<Person>?>(null) }
    var failed by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) {
        val got = withContext(Dispatchers.IO) { api.friends() }
        if (got == null) failed = true else friends = got
    }
    Sheet(words.chat.addPeople, close) {
        LookTitle(words.chat.addPeople, close)
        ErrorBox(error ?: words.errors.network.takeIf { failed })
        // A member shows with a Gom ID when they are a friend, so the Gom ID is how a friend inside is told.
        val inside = members.mapNotNull { it.gomId }.toSet()
        val addable = friends?.filterNot { it.gomId in inside }
        // Someone added meanwhile is no longer asked for again.
        val chosen = picked.filter { id -> addable.orEmpty().any { it.gomId == id } }
        if (addable == null) {
            if (!failed) Hint(words.common.loading)
        } else if (addable.isEmpty()) {
            Hint(words.chat.addNone)
        } else {
            PickPeople(addable, gom.pictures, search, chosen, { picked = it })
        }
        if (chat.joinApproval) Hint(words.chat.addNeedsApproval)
        ButtonRow(end = true) {
            Fit { Button(words.common.cancel, secondary = true, act = close) }
            Fit { Button(if (chosen.isEmpty()) words.group.add else words.chat.addConfirm(chosen.size), enabled = !busy && chosen.isNotEmpty()) { add(chosen) } }
        }
    }
}

/** How long new messages last (MSG-46): a choice for who may set it, else what it is now; with what it cannot stop, in the open. */
@Composable
private fun Disappearing(chat: Conversation, may: Boolean, offered: Any?, set: (Long?) -> Unit) {
    val words = LocalWords.current
    val look = LocalLook.current
    Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)).background(look.colour(look.pair.tint)).padding(14.dp),
        horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        Icon(look.colour(look.pair.tintText), "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z", "M12 11v5M12 8h.01", size = 18.dp)
        BasicText(words.chat.disappearNote, style = style(look.pair.tintText, 14))
    }
    if (!may) {
        Named(words.chat.disappearNow, lasts(chat.disappearSeconds))
        return
    }
    val choices = listOf<Long?>(null) + (offered as? List<*>)?.filterIsInstance<Long>().orEmpty()
    val card = RoundedCornerShape(16.dp)
    Column(Modifier.fillMaxWidth().clip(card).border(1.dp, look.colour(look.pair.border), card).padding(6.dp).selectableGroup()) {
        for (seconds in choices) {
            val chosen = seconds == chat.disappearSeconds
            Box(
                Modifier.fillMaxWidth().heightIn(min = 48.dp).clip(RoundedCornerShape(12.dp))
                    .background(if (chosen) look.colour(look.pair.btn) else Color.Transparent)
                    .selectable(selected = chosen, role = Role.RadioButton) { if (!chosen) set(seconds) }.padding(horizontal = 14.dp),
                contentAlignment = Alignment.CenterStart,
            ) { BasicText(lasts(seconds), style = style(if (chosen) Colours.onBtn else look.pair.text, 16)) }
        }
    }
}
