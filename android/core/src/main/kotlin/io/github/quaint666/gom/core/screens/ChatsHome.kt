package io.github.quaint666.gom.core.screens

import android.Manifest
import android.content.pm.PackageManager
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.LifecycleStartEffect
import io.github.quaint666.gom.core.Failure
import io.github.quaint666.gom.core.Gom
import io.github.quaint666.gom.core.Me
import io.github.quaint666.gom.core.chats.RoomsApi
import io.github.quaint666.gom.core.chats.ThreadsApi
import io.github.quaint666.gom.core.chats.find
import io.github.quaint666.gom.core.contacts.ReportTarget
import io.github.quaint666.gom.core.contacts.ReportedSealed
import io.github.quaint666.gom.core.e2e.Envelope64
import io.github.quaint666.gom.core.live.watchNetwork
import io.github.quaint666.gom.core.notify.TappedPage
import io.github.quaint666.gom.core.notify.tappedChat
import io.github.quaint666.gom.core.notify.tappedPage
import io.github.quaint666.gom.core.number
import io.github.quaint666.gom.core.rooms.AudioRoom
import io.github.quaint666.gom.core.say
import io.github.quaint666.gom.core.settings.SettingsApi
import io.github.quaint666.gom.shared.Colours
import java.util.concurrent.ConcurrentHashMap
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

private const val GEAR = "M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1 -2.8 2.8l-.1-.1a1.7 1.7 0 0 0 -1.8 -.3 1.7 1.7 0 0 0 -1 1.5V21" +
    "a2 2 0 1 1 -4 0v-.1a1.7 1.7 0 0 0 -1.1 -1.5 1.7 1.7 0 0 0 -1.8 .3l-.1.1a2 2 0 1 1 -2.8 -2.8l.1-.1a1.7 1.7 0 0 0 .3 -1.8 1.7 1.7 0 0 0 -1.5 -1H3" +
    "a2 2 0 1 1 0 -4h.1a1.7 1.7 0 0 0 1.5 -1.1 1.7 1.7 0 0 0 -.3 -1.8l-.1-.1a2 2 0 1 1 2.8 -2.8l.1.1a1.7 1.7 0 0 0 1.8 .3H9a1.7 1.7 0 0 0 1 -1.5V3" +
    "a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8 -.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0 -.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21" +
    "a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0 -1.5 1z M12 15a3 3 0 1 0 0 -6 3 3 0 0 0 0 6z"

/** How long there has to be no connection before the list says so: a quick reconnect on coming back says nothing (MSG-62). */
const val OFFLINE_AFTER_MS = 1_000L

/** [on], but only once it has stayed so for [OFFLINE_AFTER_MS]; off at once. */
@Composable
internal fun lasting(on: Boolean): Boolean {
    var lasted by remember { mutableStateOf(false) }
    LaunchedEffect(on) {
        if (on) delay(OFFLINE_AFTER_MS)
        lasted = on
    }
    return on && lasted
}

/** How often the times of the rows are looked at again, and a mute that has run out ends. */
/** How long opening waits for the socket before it asks without it. */
private const val LINE_WAIT_MS = 2_000L
internal const val CLOCK_MS = 30_000L

/**
 * What a signed-in member sees: their chats, a conversation opened from them, and Settings. [ended]: the server no longer takes the sign-in, or this app.
 */
@Composable
fun ChatsHome(gom: Gom, me: Me, signOut: () -> Failure?, signedOut: () -> Unit, ended: () -> Unit, tapped: String? = null,
    tappedDone: () -> Unit = {}, toPicture: Boolean = false, atPicture: () -> Unit = {}) {
    val words = LocalWords.current
    val scope = rememberCoroutineScope()
    val chats = remember(me.id) { gom.take(me) }
    DisposableEffect(chats) { onDispose { gom.give(chats) } }
    /** This screen among those showing the chats. */
    val window = remember { Any() }
    val list = chats.list
    // What the phone kept of the list is there in the first frame (UX-21).
    val state = chats.state
    // The last lines of encrypted chats, opened on this phone and kept nowhere else.
    var lines by remember(list) { mutableStateOf(shelvedPreviews(gom.e2e, me.id, state.chats.orEmpty())) }
    // The sealed last lines that have been tried: only of one of these is it said that it does not open.
    var tried by remember(list) { mutableStateOf(emptySet<Envelope64>()) }
    val unopened = remember(list, state.offline) { ConcurrentHashMap.newKeySet<Envelope64>() }
    LaunchedEffect(state.chats) {
        val all = state.chats ?: return@LaunchedEffect
        lines = withContext(Dispatchers.IO) {
            gom.e2e?.listed(me.id, all.map { it.id }.toSet())
            previews(gom.e2e, me.id, all, unopened)
        }
        tried = all.mapNotNull { it.lastMessage?.envelope }.toSet()
    }
    val ahead = remember(list) { ConcurrentHashMap<String, Long>() }
    LaunchedEffect(state.chats) {
        val all = state.chats ?: return@LaunchedEffect
        withContext(Dispatchers.IO) { openAhead(gom, me.id, all, ahead, chats::shutIn) }
    }
    // A picture chosen before its chat was in the list could not be judged, and waited (E2E-38).
    LaunchedEffect(state.chats) { if (state.chats != null) withContext(Dispatchers.IO) { gom.tray.wake() } }
    var now by remember { mutableStateOf(System.currentTimeMillis()) }
    var settings by rememberSaveable { mutableStateOf(toPicture) }
    // Set when a new sign-in was answered "Not me": Settings then opens at the password.
    var notMe by rememberSaveable { mutableStateOf(false) }
    var open by rememberSaveable { mutableStateOf<String?>(null) }
    var people by rememberSaveable { mutableStateOf(false) }
    // The open conversation's information is over it (GRP-21).
    var info by rememberSaveable { mutableStateOf(false) }
    // A group's card over it, and the view the information is then opened at (GRP-19).
    var card by rememberSaveable { mutableStateOf(false) }
    var infoAt by rememberSaveable { mutableStateOf<String?>(null) }
    // "My stickers" over the conversation: empty for the list, else the pack to edit; null when not there.
    var packs by rememberSaveable { mutableStateOf<String?>(null) }
    // A new group being made: the Gom ID of the friend it was begun from, or empty; null when none is.
    var making by rememberSaveable { mutableStateOf<String?>(null) }
    // The part of Settings a tapped notification names (NOT-23).
    var settingsAt by rememberSaveable { mutableStateOf(if (toPicture) PROFILE else null) }
    LaunchedEffect(Unit) { atPicture() }
    // The open conversation's place, kept while its information covers it.
    val places = rememberSaveableStateHolder()
    // The threads list over the conversation, and the name of a new one: empty, or from the message it starts from.
    var listing by rememberSaveable { mutableStateOf(false) }
    var listingRooms by rememberSaveable { mutableStateOf(false) }
    var naming by rememberSaveable { mutableStateOf<String?>(null) }
    /** Another conversation, or none: nothing of the one before stays over it. */
    fun show(id: String?) {
        if (id != open) open?.let(places::removeState)
        open = id
        listing = false
        listingRooms = false
        naming = null
        info = false
        card = false
        infoAt = null
        packs = null
        making = null
    }
    val tab = rememberListTab()
    val contacts = rememberContacts(gom)
    val notices = rememberAccountNotices(gom, chats.news)
    val settingsData = remember(me.id) { SettingsData(SettingsApi(gom.http, gom.chats)).seed(gom) }
    val painted = LocalAppearance.current
    // Asked for at the start, so that Settings has it when it is first opened.
    LaunchedEffect(settingsData) { settingsData.load(gom, painted, askWho = false) }
    // The public pages' words, before one is opened.
    val language = LocalLanguage.current
    LaunchedEffect(language) { withContext(Dispatchers.IO) { gom.pages.ahead(language) } }
    LaunchedEffect(chats.friendNews, contacts.news, chats.settled) { if (chats.settled) contacts.loadFor(chats.friendNews) }

    // A tapped notification: what it names, else Chats; Back then leads to Chats (NOT-23).
    LaunchedEffect(tapped) {
        if (tapped == null) return@LaunchedEffect
        settings = false
        settingsAt = null
        notMe = false
        people = false
        show(tappedChat(tapped))
        when (tappedPage(tapped)) {
            TappedPage.FRIEND_REQUESTS -> {
                people = true
                contacts.groups = false
                contacts.open(ContactsPages.REQUESTS)
            }
            TappedPage.JOIN_REQUESTS -> {
                settings = true
                settingsAt = REQUESTS
            }
            TappedPage.CONTACT_MESSAGES -> {
                settings = true
                settingsAt = CONTACT
            }
            null -> {}
        }
        tappedDone()
    }
    // Looked at only while the app is in front (PLT-9, NOT-9).
    Watches(gom, open)

    // The socket is held while the app is in front (DLV-12), and replaced when the phone's network changes (DLV-13).
    val app = LocalContext.current.applicationContext
    LifecycleStartEffect(chats) {
        chats.enter()
        val network = watchNetwork(app) { chats.live.networkChanged() }
        onStopOrDispose {
            network.close()
            chats.leave()
        }
    }
    ChatShortcuts(gom, me, state.chats)
    // A tapped shortcut: its conversation; one that is not the person's any more leaves them on Chats (PLT-53).
    LaunchedEffect(gom.sharing.wanted) {
        val at = gom.sharing.wanted ?: return@LaunchedEffect
        settings = false
        notMe = false
        people = false
        show(at)
        gom.sharing.opened()
    }
    // On coming back the list is asked for again, after what was kept is on screen.
    LifecycleResumeEffect(list) {
        gom.sharing.sweep()
        val stayed = chats.up
        val asked = scope.launch(Dispatchers.IO) {
            list.restore()
            // Before the socket has said how it stands, connecting asks for the list: once is enough (PLT-57).
            if (!chats.up) {
                withTimeoutOrNull(LINE_WAIT_MS) { snapshotFlow { chats.settled }.first { it } }
                chats.settle()
            }
            // Still connected from before, or with no connection, nothing else asks for it.
            if (!chats.up || stayed) list.refresh()
        }
        onPauseOrDispose { asked.cancel() }
    }
    LaunchedEffect(Unit) {
        while (true) {
            delay(CLOCK_MS)
            now = System.currentTimeMillis()
        }
    }
    LaunchedEffect(state) {
        now = System.currentTimeMillis()
        if (state.ended || state.failure?.code == "app_update_required") ended()
        // Whatever the list took may be of the open chat too; and what it shows has reached this device (DLV-10).
        withContext(Dispatchers.IO) {
            chats.reread()
            chats.reporting.listed(state.chats.orEmpty())
        }
    }

    val offline = lasting(state.offline)
    // What was typed and not sent, and what it answers, for each chat: kept while the app is, also when Android ends it (MSG-67).
    val writings = rememberSaveable(saver = Writing.keptIn(chats.writings)) { chats.writings }
    val threads = remember(me.id) { Threads(ThreadsApi { method, path, json -> gom.http.send(method, path, json) }) }
    var namingBusy by remember { mutableStateOf(false) }
    var namingFailure by remember { mutableStateOf<String?>(null) }
    var threadNote by remember { mutableStateOf<Failure?>(null) }
    val found = open?.let { id -> state.chats?.find(id, threads.held(id)) }
    // The group on screen, or whose thread is; its threads are asked for as it opens, and as they change.
    val groupId = found?.takeIf { it.group }?.home
    LaunchedEffect(groupId, chats.threadNews, chats.changes) {
        if (groupId != null) withContext(Dispatchers.IO) { threads.load(groupId) }
    }
    val rooms = remember(me.id) { Rooms(RoomsApi { method, path, json -> gom.http.send(method, path, json) }) }
    LaunchedEffect(groupId, chats.roomNews, chats.changes) {
        if (groupId != null && gom.rooms.available) withContext(Dispatchers.IO) { rooms.load(groupId) }
    }
    val inRoom by remember(gom.rooms) { gom.rooms.here }.collectAsState(null)
    // The room being named: one of the group's to change, or null for a new one; [namingRoom] says the sheet is up.
    var namingRoom by remember { mutableStateOf(false) }
    var changingRoom by remember { mutableStateOf<AudioRoom?>(null) }
    var roomBusy by remember { mutableStateOf(false) }
    var roomFailure by remember { mutableStateOf<String?>(null) }
    // Joining asks for the microphone first; refused, the room's screen says so.
    val context = LocalContext.current
    val wanted = remember { arrayOfNulls<() -> Unit>(1) }
    val askMic = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { wanted[0]?.invoke(); wanted[0] = null }
    fun joinRoom(group: String, room: AudioRoom) {
        val under = state.chats?.firstOrNull { it.id == group }?.title.orEmpty()
        val go = {
            gom.roomShrunk = false
            gom.rooms.join(group, under, room.id, room.name)
        }
        listing = false
        listingRooms = false
        if (context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) go()
        else {
            wanted[0] = go
            askMic.launch(Manifest.permission.RECORD_AUDIO)
        }
    }
    // A thread is drawn once its name and how far it was read are known, or known not to be had.
    val chat = found?.takeIf { it.thread == null || threads.asked(it.home) }
    val look = LocalLook.current
    fun message(gomId: String) = contacts.message(gomId) { id ->
        withContext(Dispatchers.IO) { list.refresh() }
        show(id)
    }
    /** A friend's chat, opened, and a call to them from it. */
    val call: ((String) -> Unit)? = { gomId: String ->
        contacts.message(gomId) { id ->
            val friend = contacts.lists?.friends?.firstOrNull { it.gomId == gomId }
            withContext(Dispatchers.IO) { list.refresh() }
            show(id)
            gom.calls.call(id, friend?.name.orEmpty(), friend?.avatar, video = false)
        }
    }.takeIf { gom.calls.available }
    /** Contacts at one of its pages, from wherever the person is. */
    fun contactsAt(page: String) {
        show(null)
        settings = false
        people = true
        contacts.groups = false
        contacts.open(page)
    }
    val around = ContactsAround(open = { show(it) }, message = { message(it) }, call = call, chatsChanged = { left ->
        scope.launch(Dispatchers.IO) {
            // Left: what the phone holds of its messages goes too (MSG-65).
            left?.let(gom.chats::forget)
            list.refresh()
        }
    }, newGroup = { with -> making = with.orEmpty() }, groupInfo = { id -> show(id); info = true })
    // Left, ended or removed from: the open conversation and whatever is over it give way to Chats (GRP-22).
    var there by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(chat?.id, state.chats) {
        if (chat != null) there = chat.id else if (open != null && open == there && found == null) show(null)
    }
    fun reload() = list.refresh()
    // A profile, cover or group picture being looked at, over everything (MED-19).
    var large by remember { mutableStateOf<LargePicture?>(null) }
    val enlarge = remember { { picture: LargePicture -> large = picture } }
    // Drawn by the list, a conversation, Contacts and Settings; not by what stands in the whole screen's place.
    val barShown = offline && !gom.sharing.waiting && making == null && !(chat != null && (info || packs != null))
    var notice by remember { mutableStateOf<String?>(null) }
    val tell = remember { { said: String -> notice = said } }
    CompositionLocalProvider(LocalLarge provides enlarge, LocalBarShown provides barShown, LocalNotice provides tell) { Box(Modifier.fillMaxSize().background(look.colour(look.pair.bg))) {
        // What another app shared is asked about first, in place of whatever was open (PLT-51).
        val sharing = gom.sharing.waiting
        // A conversation pads itself, so that its menu's shade reaches the edges.
        val with = making
        if (sharing) {
            SharePicker(gom, me, state.chats, { writings.getOrPut(it) { Writing() } }) {
                settings = false
                notMe = false
                people = false
                show(it)
            }
        } else if (with != null) {
            NewGroupScreen(gom, with, ::reload, back = { making = null }) { id ->
                show(id)
                settings = false
            }
        } else if (chat == null && found != null) {
            // A thread whose name has not come yet: nothing for a moment.
        } else if (chat != null) {
            // A card can open another conversation from this one: nothing of the first screen is carried over.
            key(chat.id) {
                val shown = remember(chats) { chats.show(window, chat.id) }
                DisposableEffect(shown) { onDispose { chats.hide(window, shown) } }
                val editing = packs
                if (editing != null) {
                    Box(Modifier.fillMaxSize().safeDrawingPadding()) {
                        BackHandler { packs = null }
                        MyStickersScreen(gom, editing.ifEmpty { null }, LocalWords.current.common.back, back = { packs = null })
                    }
                } else if (info) {
                    ChatInfo(gom, me, chat, shown, chats.changes, now, ::reload, report = { title ->
                        contacts.report = ReportTarget(title, canBlock = false, conversationId = chat.id)
                    }, close = { info = false; infoAt = null }, person = contacts::openCard,
                        search = {
                            shown.seeking = true
                            info = false
                        }, start = infoAt)
                } else places.SaveableStateProvider(chat.id) {
                    val here = ThreadsHere(if (chat.group) threads.of(chat.home) else emptyList(),
                        state.chats?.firstOrNull { it.id == chat.home }?.title.orEmpty(), open = ::show, list = { listing = true },
                        start = { naming = it },
                        rooms = { listingRooms = true }.takeIf { gom.rooms.available },
                        // Two rooms of one name: the list says which.
                        join = { title ->
                            rooms.of(chat.home)?.singleOrNull { it.name == title && it.people.isNotEmpty() }
                                ?.let { room -> { joinRoom(chat.home, room) } }
                        },
                        close = chat.thread?.takeIf { it.startedBy == me.id || chat.role == "leader" || chat.role == "deputy" }?.let {
                            { closed: Boolean ->
                                scope.launch(Dispatchers.IO) {
                                    threadNote = threads.close(chat.id, closed)
                                    threads.load(chat.home)
                                }
                            }
                        })
                    ConversationScreen(gom, me, chat, shown, chats.readable, chats.reporting, offline, now,
                        writings.getOrPut(chat.id) { Writing() },
                        // Back from a thread is its group; what was read there is taken off the group's count.
                        back = {
                            val from = chat.thread?.group
                            show(from)
                            if (from != null) scope.launch(Dispatchers.IO) {
                                list.refresh()
                                threads.load(from)
                            }
                        }, threads = here, retry = chats::retry, discard = chats::discard,
                        reconnect = chats::reconnect, sticker = { code, reply -> chats.sendSticker(chat.id, code, reply) },
                        info = { info = true }, myStickers = { packs = it.orEmpty() }, person = contacts::openCard, report = { said ->
                            val friend = contacts.lists?.friends?.any { it.id == said.senderId } == true
                            contacts.report = ReportTarget(said.senderName, friend, conversationId = chat.id, messageId = said.id,
                                sealed = said.envelope?.let { ReportedSealed(said.senderId, said.clientId, it) })
                        }, forwards = Forwards(state.chats.orEmpty(), chats::forward, chats::takesReadable),
                            typing = { chats.typing(chat.id) }, groupCard = { card = true }) { body, reply, mentions ->
                            chats.send(chat.id, body, reply, mentions)
                        }
                }
                if (card && chat.group && !info && packs == null) ChatInfo(gom, me, chat, shown, chats.changes, now, ::reload,
                    report = { title -> contacts.report = ReportTarget(title, canBlock = false, conversationId = chat.id) },
                    close = { card = false }, person = contacts::openCard, search = {}, card = true,
                    full = { at -> card = false; infoAt = at; info = true })
                var under by remember(chat.home) { mutableStateOf(emptyMap<String, String>()) }
                val held = threads.of(chat.home)
                LaunchedEffect(listing, held) {
                    val group = state.chats?.firstOrNull { it.id == chat.home } ?: return@LaunchedEffect
                    val chars = gom.client.kept()?.limits?.number("listPreviewChars") ?: 0
                    if (listing) under = withContext(Dispatchers.IO) { threadUnder(group, held, me.id, words, gom.e2e, chars, unopened) }
                }
                if (listing && chat.group) ThreadsSheet(threads.of(chat.home), threads.asked(chat.home), here = chat.id, group = chat.home,
                    open = ::show, new = { listing = false; naming = "" }, close = { listing = false }, under = under)
                if (listingRooms && chat.group && gom.rooms.available) Sheet(words.rooms.title, { listingRooms = false }, menu = true) {
                    RoomRows(gom, rooms.of(chat.home), here = inRoom?.takeIf { it.problem == null }?.room,
                        mayChange = { it.people.isEmpty() && (it.createdBy == me.id || chat.role == "leader" || chat.role == "deputy") },
                        join = { joinRoom(chat.home, it) }, change = { listingRooms = false; changingRoom = it; namingRoom = true },
                        new = { listingRooms = false; changingRoom = null; namingRoom = true })
                }
                if (namingRoom && chat.group) {
                    val limits = gom.client.kept()?.limits.orEmpty()
                    val changing = changingRoom
                    fun done(act: () -> Failure?) {
                        roomBusy = true
                        roomFailure = null
                        scope.launch {
                            val failure = withContext(Dispatchers.IO) { act().also { if (it == null) rooms.load(chat.home) } }
                            roomBusy = false
                            if (failure == null) {
                                namingRoom = false
                                listingRooms = true
                            } else roomFailure = words.say(failure, limits)
                        }
                    }
                    RoomNameSheet(changing, limits.number("nameChars"), roomBusy, roomFailure,
                        save = { name -> done { if (changing == null) rooms.make(chat.home, name) else rooms.rename(changing.id, name) } },
                        delete = { if (changing != null) done { rooms.delete(changing.id) } },
                        close = { namingRoom = false; roomFailure = null })
                }
                naming?.takeIf { chat.group }?.let { root ->
                    val limits = gom.client.kept()?.limits.orEmpty()
                    NewThreadSheet(limits.number("nameChars"), namingBusy, namingFailure, start = { name ->
                        namingBusy = true
                        namingFailure = null
                        scope.launch {
                            val started = withContext(Dispatchers.IO) {
                                threads.start(chat.home, name, root.takeIf { it.isNotEmpty() }).also {
                                    // The list names the thread before it is shown.
                                    if (it.id != null) {
                                        list.refresh()
                                        threads.load(chat.home)
                                    }
                                }
                            }
                            namingBusy = false
                            if (started.id != null) show(started.id)
                            else namingFailure = started.failure?.let { words.say(it, limits) }
                        }
                    }, close = { naming = null; namingFailure = null })
                }
                threadNote?.let { failure ->
                    Sheet(words.threads.title, { threadNote = null }) {
                        ErrorBox(words.say(failure, gom.client.kept()?.limits.orEmpty()))
                        Choice(words.common.close) { threadNote = null }
                    }
                }
            }
        } else SheetsOver {
            Column(Modifier.fillMaxSize().safeDrawingPadding()) {
                // The chat list draws its own; this is for the other two places.
                if (offline && (settings || people)) Offline(words.chat.offline, chats::reconnect)
                Box(Modifier.weight(1f).fillMaxWidth()) {
                    if (settings) {
                        BackHandler { settings = false; settingsAt = null; notMe = false }
                        key(settingsAt) {
                            SettingsScreen(gom, me, chats.outbox::count, signOut, signedOut, start = if (notMe) ACCOUNT else settingsAt, notMe = notMe, data = settingsData)
                        }
                    } else if (people) {
                        BackHandler { people = false }
                        ContactsScreen(gom, contacts, state.chats, around)
                    } else {
                        Column {
                            AccountNotices(notices) { notMe = true; settings = true }
                            PushOffer(gom)
                            val chars = gom.client.kept()?.limits?.number("listPreviewChars") ?: 0
                            ListTab(tab, gom, me, list, state.copy(offline = offline, chats = state.chats?.map { it.reading(lines[it.id], chars, it.lastMessage?.envelope in tried) }),
                                now, chats::reconnect,
                                addFriend = { contactsAt(ContactsPages.ADD) },
                                newGroup = { making = "" },
                                unsent = { id -> writings[id]?.takeIf { it.editing == null }?.draft?.text?.toString().orEmpty() }) { open = it }
                        }
                    }
                }
                // Not over the keyboard, where they would take what little room is left (UX-44). Read as yes or no, not the height.
                val density = LocalDensity.current
                val ime = WindowInsets.ime
                val typing by remember(density, ime) { derivedStateOf { ime.getBottom(density) > 0 } }
                if (!(settings && settingsData.reading) && !typing) Tabs(if (settings) Place.SETTINGS else if (people) Place.CONTACTS else Place.CHATS, contacts.lists?.incoming?.size ?: 0) {
                    settings = it == Place.SETTINGS
                    settingsAt = null
                    people = it == Place.CONTACTS
                    notMe = false
                }
            }
        }
        if (!sharing && found == null && !settings && !people && making == null) ListMenu(tab, gom, list, state, now) { making = it }
        ContactOverlays(gom, contacts, state.chats.orEmpty().map { it.id to it.memberCount }, open = { show(it) },
            message = { message(it) }, requests = { contactsAt(ContactsPages.REQUESTS) }, call = call)
        large?.let { LargeViewer(gom.pictures, it) { large = null } }
        notice?.let { said -> Notice(said, Modifier.align(Alignment.BottomCenter).navigationBarsPadding()) { notice = null } }
    } }
}

private enum class Place { CHATS, CONTACTS, SETTINGS }

private const val PEOPLE = "M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 20c0-3.5 2.9-6 6.5-6s6.5 2.5 6.5 6zM17.2 11.4a2.8 2.8 0 1 0 0-5.6 2.8 2.8 0 0 0 0 5.6z" +
    "M16.9 14c3 0 5.1 2.2 5.1 6h-5.1c0-2.2-.7-4.1-1.9-5.4.6-.4 1.2-.6 1.9-.6z"

/** The places at the foot, the one you are in lit by a pill (`.tabbar`, CON-8); [requests] waiting are counted on Contacts (FRD-10). */
@Composable
private fun Tabs(at: Place, requests: Int, choose: (Place) -> Unit) {
    val words = LocalWords.current
    val look = LocalLook.current
    Row(Modifier.fillMaxWidth().background(look.colour(look.pair.surface)).padding(horizontal = 8.dp, vertical = 4.dp).selectableGroup(),
        horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        val places = listOf(Place.CHATS to words.common.chats, Place.CONTACTS to words.common.contacts, Place.SETTINGS to words.common.settings)
        for ((place, label) in places) {
            val chosen = place == at
            val tint = look.colour(if (chosen) look.pair.tintText else look.pair.muted)
            val pill = RoundedCornerShape(16.dp)
            Box(Modifier.weight(1f)) {
                Column(
                    Modifier.fillMaxWidth().heightIn(min = 56.dp).clip(pill)
                        .background(if (chosen) look.colour(look.pair.tint) else androidx.compose.ui.graphics.Color.Transparent)
                        .selectable(selected = chosen, role = Role.Tab) { choose(place) }.padding(vertical = 6.dp),
                    horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    when (place) {
                        Place.CHATS -> Filled(tint, LOGO, box = 100f, size = 24.dp)
                        Place.CONTACTS -> Filled(tint, PEOPLE, box = 24f, size = 24.dp)
                        Place.SETTINGS -> Filled(tint, GEAR, box = 24f, size = 24.dp)
                    }
                    BasicText(label, style = style(if (chosen) look.pair.tintText else look.pair.muted, 13, FontWeight.SemiBold, TextAlign.Center))
                }
                if (place == Place.CONTACTS && requests > 0) {
                    val said = words.friends.requestCount(requests)
                    BasicText(if (requests > 99) "99+" else requests.toString(),
                        Modifier.align(Alignment.TopEnd).padding(end = 12.dp).clip(RoundedCornerShape(16.dp))
                            .background(look.colour(look.pair.badge)).clearAndSetSemantics { contentDescription = said }
                            .padding(horizontal = 7.dp),
                        style = style(Colours.onBtn, 13, FontWeight.SemiBold, TextAlign.Center))
                }
            }
        }
    }
}
