package io.github.quaint666.gom.core.screens

import android.content.ClipData
import android.content.ClipboardManager
import android.net.Uri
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
import androidx.compose.foundation.layout.safeDrawingPadding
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
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.zIndex
import androidx.lifecycle.compose.LifecycleResumeEffect
import io.github.quaint666.gom.core.Failure
import io.github.quaint666.gom.core.Gom
import io.github.quaint666.gom.core.Me
import io.github.quaint666.gom.core.calls.call
import io.github.quaint666.gom.core.calls.offers
import io.github.quaint666.gom.core.chats.Conversation
import io.github.quaint666.gom.core.e2e.Content
import io.github.quaint666.gom.core.e2e.Readable
import io.github.quaint666.gom.core.e2e.ReadableWords
import io.github.quaint666.gom.core.e2e.Safety
import io.github.quaint666.gom.core.groups.Member
import io.github.quaint666.gom.core.number
import io.github.quaint666.gom.core.say
import io.github.quaint666.gom.core.thread.Changes
import io.github.quaint666.gom.core.thread.MessageActions
import io.github.quaint666.gom.core.thread.Passed
import io.github.quaint666.gom.core.thread.Passing
import io.github.quaint666.gom.core.thread.Quote
import io.github.quaint666.gom.core.chats.GroupThread
import io.github.quaint666.gom.core.thread.Reporting
import io.github.quaint666.gom.core.thread.SendState
import io.github.quaint666.gom.core.thread.ThreadMessage
import io.github.quaint666.gom.core.thread.ThreadRow
import io.github.quaint666.gom.core.thread.forwardable
import io.github.quaint666.gom.core.thread.keyLines
import io.github.quaint666.gom.core.thread.mentionedIds
import io.github.quaint666.gom.core.thread.seen
import io.github.quaint666.gom.core.thread.takeForField
import io.github.quaint666.gom.core.thread.threadRows
import io.github.quaint666.gom.shared.Colours
import io.github.quaint666.gom.shared.Lists
import io.github.quaint666.gom.shared.Words
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.time.ZoneId

/** The test tag of the messages that scroll. */
const val THREAD = "thread"

private const val BACK = "M15 5l-7 7 7 7"
private val VIDEO = arrayOf("M4 7h10a1 1 0 0 1 1 1v8a1 1 0 0 1 -1 1H4a1 1 0 0 1 -1 -1V8a1 1 0 0 1 1 -1z", "M15 10.5l6-3.5v10l-6-3.5")
private val INFO = arrayOf("M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18z", "M12 11v5", "M12 8h.01")
private const val DOWN = "M5 9l7 7 7-7"

/** The room under the newest message, where the typing line lies (MSG-22). */
private val TYPING_ROOM = 24.dp

/** How near the end still counts as looking at the newest message. */
private val NEAR_END = 80.dp

private const val NOTE_MS = 4_000L

/**
 * A conversation (`pages/chat.tsx`'s thread pane): its name, then the messages the phone kept and after them the server's, opening at
 * the first unread one. [chat] is its row of the list, [open] what is held of it while it is on screen.
 */
@Composable
fun ConversationScreen(gom: Gom, me: Me, chat: Conversation, open: OpenThread, readableWords: ReadableWords,
    reporting: Reporting, offline: Boolean, now: Long,
    writing: Writing, back: () -> Unit, retry: (String) -> Unit, discard: (String) -> Unit, reconnect: () -> Unit,
    sticker: (String, Quote?) -> Unit,
    /** The chat's information (MSG-58, GRP-19). */
    info: () -> Unit,
    /** "My stickers", at one pack or at its list (MED-16). */
    myStickers: (String?) -> Unit,
    /** [person] opens someone's card (CON-10); [report] the report of a message (RPT-1). */
    person: (String) -> Unit = {}, report: (ThreadMessage) -> Unit = {},
    /** Passing a message on to other conversations (MSG-49). */
    forwards: Forwards? = null,
    /** Says that this person is typing here (MSG-22). */
    typing: () -> Unit = {},
    /** The groups' threads, and what a group's screen or a thread's can do with them. */
    threads: ThreadsHere = ThreadsHere(),
    /** A group's name or picture in the header opens its card (GRP-19). */
    groupCard: () -> Unit = info,
    /** A call to the other person of a one-to-one chat; a bubble sends it to the whole app. */
    calls: (video: Boolean) -> Unit = { gom.calls.call(chat, it) }, backToAndroid: Boolean = false,
    send: (String, Quote?, List<String>) -> Unit) {
    val words = LocalWords.current
    val scope = rememberCoroutineScope()
    var reached by rememberSaveable(chat.id) { mutableStateOf<Long?>(null) }
    // Read before the first frame, so that a chat never shows empty while its own copy is fetched (MSG-65).
    remember(open) {
        open.apply {
            thread.restore(reached)
            this.words.restore(this.state.messages)
        }
    }
    val state = open.state
    // What was read when it was opened: the divider stays where it was while the chat is read.
    val lastRead by rememberSaveable(chat.id) { mutableLongStateOf(chat.lastReadSeq) }
    val unread by rememberSaveable(chat.id) { mutableStateOf(chat.unread) }
    // In a bubble the system's own Back is what closes it: taken here, nothing could (NOT-27).
    BackHandler(enabled = !backToAndroid, onBack = back)
    var searching by rememberSaveable(chat.id) { mutableStateOf(false) }
    LaunchedEffect(open.seeking) {
        if (open.seeking) {
            searching = true
            open.seeking = false
        }
    }
    // The first unread message that mentions you, until it has been in view (MSG-26).
    var mention by rememberSaveable(chat.id) { mutableStateOf(chat.firstMentionId.takeIf { chat.mentioned }) }
    // The picture the viewer shows: kept when the screen turns (MED-38).
    var viewing by rememberSaveable(chat.id) { mutableStateOf<String?>(null) }
    // The message whose menu is open, the one whose reactions are named, and the one a quote is taking the person to.
    var menu by remember(chat.id) { mutableStateOf<String?>(null) }
    var named by remember(chat.id) { mutableStateOf<String?>(null) }
    // What is being passed on: a message's id, or one picture of it from the viewer; kept when the screen turns.
    var passing by rememberSaveable(chat.id) { mutableStateOf<String?>(null) }
    var passingPicture by rememberSaveable(chat.id) { mutableStateOf<String?>(null) }
    var passingNow by remember(chat.id) { mutableStateOf(false) }
    // Starts with what there is to tell about a share just put here.
    var note by remember(chat.id) { mutableStateOf(gom.sharing.takeNote()) }
    val limits = remember(open) { gom.client.kept()?.limits.orEmpty() }
    val reactions = remember(open) { gom.client.kept()?.reactions.orEmpty() }
    val actions = remember(open) { MessageActions(chat.id) { method, path, body -> gom.http.send(method, path, body) } }
    fun ask(what: () -> Failure?) {
        note = null
        scope.launch { withContext(Dispatchers.IO) { what() }?.let { note = words.say(it, limits) } }
    }
    // Null until it has been looked at; the outbox asks again for itself before anything goes.
    var readable by remember(chat.id) { mutableStateOf<Readable?>(null) }
    val changes = remember(open) { Changes(me.id, chat.id, chat.group, actions, readableWords, gom.e2e) }
    fun react(message: String, emoji: String?) = ask { changes.react(message, emoji) }
    val asks = MessageAsks(
        answerable = !chat.announcements,
        menu = { menu = it.id },
        reply = { writing.answer(it, limits.number("quoteChars")) },
        // A double tap hearts it, in place of another reaction, never taking one back (MSG-31).
        heart = { message ->
            val heart = reactions.getOrNull(1)
            if (heart != null && message.reactions.none { r -> r.emoji == heart && r.users.any { it.first == me.id } }) {
                react(message.id, heart)
            }
        },
        quote = { id -> open.sought = id },
        reactors = { named = it.id },
        view = { viewing = it },
        person = person,
    )
    // A picture to show for someone here, you among them.
    fun avatarOf(id: String): String? = when (id) {
        chat.peerId -> chat.avatar
        me.id -> me.avatar
        else -> open.members.firstOrNull { it.id == id }?.avatar
    }
    val panel = rememberPanel(gom, me.id, chat.id)
    // The custom sticker whose pack is open.
    var pack by rememberSaveable(chat.id) { mutableStateOf<String?>(null) }
    /** Sends a sticker at once, as the answer where one is being written, and remembers it (MED-24, 41). */
    fun stick(code: String) {
        note = null
        gom.recents.usedSticker(me.id, code)
        panel.used++
        sticker(code, if (writing.editing == null) writing.reply else null)
        if (writing.editing == null) writing.answered()
    }
    val device = LocalContext.current
    val files = rememberFiles(gom.player, gom.attachments) { note = it }
    val recorder = rememberRecorder(gom, me.id, chat.id, limits.number("fileBytes").toLong()) { note = it }
    // The "+" asks which: pictures, or files (MED-22).
    var adding by remember(chat.id) { mutableStateOf(false) }
    val tray = rememberTray(gom.tray, me.id, chat.id)
    fun add(chosen: List<Uri>) {
        note = null
        scope.launch {
            val most = limits.number("attachments")
            val room = if (most > 0) (most - tray.count { !it.voice }).coerceAtLeast(0) else chosen.size
            if (chosen.size > room) note = words.errors.tooManyAttachments(most)
            withContext(Dispatchers.IO) {
                gom.tray.addPicked(device.applicationContext, me.id, chat.id, chosen.take(room), { mostBytes(limits, it) },
                    words.chat.fileFallbackName)
            }
        }
    }
    val pickPictures = rememberPicturePicker(videos = true, picked = ::add)
    val pickFiles = rememberFilePicker(::add)
    val attach = Attach(tray, { adding = true }, given = ::add) { TrayStrip(tray, gom.tray) { words.saySettings(Failure(it), limits) } }
    // A conversation that is no longer the person's takes what was chosen for it (MED-39).
    LaunchedEffect(state.gone) {
        if (state.gone) withContext(Dispatchers.IO) {
            gom.tray.forget(chat.id)
            gom.voice.bin(me.id, chat.id)
        }
    }
    // A sound whose message is taken back, removed or run out stops, as does one left behind for another chat. A chat open in
    // another window keeps its own.
    val here = remember { Any() }
    DisposableEffect(here) { onDispose { gom.sounds.release(here) } }
    LaunchedEffect(state.messages) {
        val all = state.messages ?: return@LaunchedEffect
        val held = gom.sounds.keep(here, (all + open.pending).filterNot { it.deleted }.flatMap { m -> m.attachments.mapNotNull { it.id } }.toSet())
        val heard = gom.player.now()?.id ?: return@LaunchedEffect
        if (heard !in held) gom.player.stop()
    }
    fun submit(body: String) {
        val editing = writing.editing
        note = null
        val mentions = mentionedIds(body, writing.mentions, open.members)
        if (editing == null) {
            send(body, writing.reply, mentions)
            writing.sent()
        } else {
            // What was typed stays when the server says no, so that it can be tried again.
            val target = state.messages?.firstOrNull { it.id == editing }
            scope.launch {
                val refused = withContext(Dispatchers.IO) {
                    if (target == null) Failure("not_editable") else changes.edit(target, body, mentions)
                }
                if (refused == null) writing.cancel() else note = words.say(refused, limits)
            }
        }
    }
    // A reply from a notification that could not be sealed waits in this field (E2E-53). Once taken it is not lost to leaving.
    LifecycleResumeEffect(chat.id) {
        scope.launch(NonCancellable) { withContext(Dispatchers.IO) { takeForField(gom.chats, chat.id) }?.let(writing::waited) }
        onPauseOrDispose { }
    }
    // A message taken back is no longer there to answer or change.
    LaunchedEffect(state.messages) { state.messages?.forEach { if (it.deleted) writing.gone(it.id) } }
    LaunchedEffect(note) {
        if (note == null) return@LaunchedEffect
        delay(NOTE_MS)
        note = null
    }

    LaunchedEffect(open) {
        // Made here, on the screen's own thread: what one holds cannot be read by the screen if another thread made it.
        val safetyPart = open.safety(gom, chat)
        val memberSafety = open.theirs(gom, chat)
        withContext(Dispatchers.IO) {
            open.thread.restore(reached)
            // Beside the messages, not after them: a sender's picture waits for this one.
            if (chat.group) launch { open.loadMembers() }
            open.thread.load(chat.lastSeq)
            open.loadReads()
            open.loadPins()
            // For the chat's information, so that its rows are there when it opens.
            if (chat.thread == null) {
                safetyPart.load()
                memberSafety.load()
            }
        }
    }
    LaunchedEffect(state.messages) { if (state.messages != null) reached = open.thread.from }
    // A message asked for that is further back than what is drawn: everything back to it (MSG-29).
    LaunchedEffect(open.sought, state.fetched) {
        val id = open.sought ?: return@LaunchedEffect
        if (open.state.messages?.none { it.id == id } == true) withContext(Dispatchers.IO) { open.thread.older(to = id) }
    }
    val sealedSeen = state.messages?.any { it.envelope != null || it.sealed } == true
    // The messages as they read: an encrypted one with its words, once this phone has opened it.
    val drawn = open.words.draw(state.messages, words.chat.cannotOpen, limits.number("quoteChars"))
    LaunchedEffect(state.messages, open.words.tries) {
        val all = state.messages ?: return@LaunchedEffect
        withContext(Dispatchers.IO) { open.words.open(all, chat.group) }
    }
    val secret = readable == Readable.NO || sealedSeen
    // Encrypted chats are written to only with this person's keys on the phone; without them they are only read.
    // Null until the phone's keys have been read: until then nothing is refused, so that no refusal flashes past.
    var holds by remember(chat.id) { mutableStateOf<Boolean?>(null) }
    var safety by remember(chat.id) { mutableStateOf<Safety?>(null) }
    val group = remember(chat.id) { GroupChat(gom, me.id, chat.home) }
    // A closed thread is read, and takes nothing more (THR-6).
    val shut = chat.thread?.closed == true
    val sealable = secret && if (chat.group) group.holds else holds == true && chat.kind == "direct" && chat.peerId != null
    val asking = secret && gom.e2e != null && if (chat.group) !group.looked else holds == null
    // One sent sealed is changed only where this app seals, and one sent readable only where the chat takes readable words.
    fun editable(message: ThreadMessage) = message.senderId == me.id && message.state == null && !message.deleted &&
        message.notice == null && message.sticker == null && message.body.isNotEmpty() && (!chat.announcements || me.owner) &&
        (if (message.envelope == null) readable != Readable.NO
        else sealable && !message.sealed && message.attachments.none { it.shut })
    // What opens a sealed file is held only while its message is on screen or waiting to go (E2E-80).
    for (waits in open.pending) waits.attachments.forEach(gom.attachments::hold)
    val held = if (state.gone) emptySet() else drawn?.let { all ->
        (all + open.pending).filterNot { it.deleted }.flatMap { m -> m.attachments.mapNotNull { it.sealed?.id } }.toSet()
    }
    val view = LocalView.current
    LaunchedEffect(held) { held?.let { gom.attachments.keepSealed(view, it) } }
    val failed = open.pending.count { it.state == SendState.FAILED }
    // Read here: what is launched cannot read the words.
    val title = titleOf(chat)
    // A group's keys are brought up to date where it has any, which makes none (E2E-107).
    fun catchUp(letIn: List<String> = emptyList()) {
        val news = group.refresh(letIn)
        news.given.firstOrNull()?.let { note = words.chat.keysGiven(group.name(it, words)) }
        open.words.again()
    }
    LaunchedEffect(chat.id, secret, offline, failed, chat.memberCount, open.keyNews) {
        if (secret && chat.group) withContext(Dispatchers.IO) { catchUp() }
    }
    // A one-to-one chat whose keys this phone cannot follow (E2E-89).
    var stuck by remember(chat.id) { mutableStateOf(false) }
    LaunchedEffect(chat.id, secret, sealedSeen, offline, failed) {
        val e2e = gom.e2e ?: return@LaunchedEffect
        if (!secret) return@LaunchedEffect
        withContext(Dispatchers.IO) {
            holds = e2e.holds(me.id)
            if (holds != true || chat.kind != "direct") return@withContext
            // Opening a chat with messages is a chance to hand the other person what they lack (E2E-56); an empty one gets no
            // keys until something is written.
            val news = if (sealedSeen) e2e.sync(me.id, chat.id) else null
            safety = e2e.safety(me.id, chat.id)
            if (news != null) stuck = news.stuck
            if (news?.given?.isNotEmpty() == true) note = words.chat.keysGiven(title)
            if (news?.changed?.isNotEmpty() == true) note = words.chat.keyChanged(title)
        }
    }
    LaunchedEffect(chat.id, chat.lastMessage?.sealed, sealedSeen, offline) {
        readable = withContext(Dispatchers.IO) {
            if (sealedSeen) readableWords.sealed(chat.id)
            readableWords.judge(chat.id)
        }
    }
    // A message that runs out leaves the screen when it does, not at the next thing that happens (MSG-46).
    LaunchedEffect(state.messages) {
        val next = state.messages?.mapNotNull { it.expiresAt }?.minOrNull() ?: return@LaunchedEffect
        delay((next - System.currentTimeMillis()).coerceAtLeast(0) + 1)
        withContext(Dispatchers.IO) { open.thread.reread() }
    }

    SayTyping(writing, chat.id, allowed = open.reads.enabled && !chat.announcements, say = typing)

    // This chat's colours and background, this person's own choice first; else the account's (SET-4, SET-7).
    val look = chat.palette?.let { lookFor(it) } ?: LocalLook.current
    val pattern = chat.ownPattern ?: chat.sharedPattern ?: LocalAppearance.current.pattern ?: Lists.patterns.first()
    CompositionLocalProvider(LocalLook provides look) {
        // Under what is asked before this: an app file's question (MED-7) stands in a sheet, over the thread.
        Column(Modifier.zIndex(-1f).fillMaxSize().background(look.colour(look.pair.bg)).safeDrawingPadding()) {
            // A press on the messages or the name puts the panel away (MED-24).
            Box(Modifier.closing(panel)) {
                Header(chat, gom, back, info, groupCard, person, call = { calls(false) }.takeIf { gom.calls.offers(chat) },
                    video = { calls(true) }.takeIf { gom.calls.offers(chat) }, threads = threads)
            }
            if (offline) Offline(words.chat.offline, reconnect)
            PinBar(open.pins, me.id, now) { open.sought = it }
            val messages = drawn
            Column(Modifier.padding(horizontal = 12.dp)) {
                ErrorBox(state.failure?.takeIf { messages.isNullOrEmpty() }?.let { words.say(it) })
            }
            Box(Modifier.weight(1f).fillMaxWidth().background(look.colour(look.pair.wall)).closing(panel)) {
                PatternDrawing(pattern, look.colour(look.pair.pat), zoom = 1f, Modifier.matchParentSize())
                // Composed once there is something to show, so that a redrawn screen finds the place it was reading (MSG-67).
                if (messages != null) {
                    val context = RowsContext(me.id, chat.group, ZoneId.systemDefault(), gom.pictures, gom.attachments,
                        avatarOf = ::avatarOf,
                        nameOf = { id -> if (id == me.id) me.displayName else open.members.firstOrNull { it.id == id }?.name },
                        seen = seenMark(messages, open, chat, me.id, words),
                        tick = tickOf(open, chat, me.id), retry = retry, discard = discard,
                        why = { words.saySettings(Failure(it), limits) }, asks = asks, files = files, stickers = gom.stickers,
                        pack = { panel.close(); pack = it },
                        callBack = calls.takeIf { gom.calls.offers(chat) },
                        threads = { id -> if (chat.thread == null) threads.all.filter { it.rootMessageId == id } else emptyList() },
                        openThread = threads.open, join = threads.join)
                    val pending = open.pending
                    val rows = remember(messages, pending, words, now / 60_000, group.lines, state.hasOlder) {
                        threadRows(messages, pending, if (chat.announcements) "" else me.id, lastRead, unread, now, context.zone, words,
                            keyLines(if (chat.thread == null) group.lines else emptyList(), messages, whole = !state.hasOlder, words))
                    }
                    Messages(rows, context, chat, state.hasOlder, state.loadingOlder, fetched = state.fetched && !open.words.waiting,
                        sought = open.sought, found = { open.sought = null },
                        older = { scope.launch(Dispatchers.IO) { open.thread.older() } },
                        read = { upTo -> scope.launch(Dispatchers.IO) { reporting.read(chat.id, maxOf(upTo, chat.lastSeq)) } },
                        mention = mention, mentionSeen = { mention = null }, toMention = { mention?.let(asks.quote) })
                    TypingLine(open, chat.kind == "direct", Modifier.align(Alignment.BottomStart))
                }
                // The words searched for are words of the chat: an encrypted one's are not learned either (MSG-68).
                if (searching) NoLearning(readable != Readable.YES) {
                    SearchPanel(gom.http, chat.id, me.id, now, limits, limits.number("searchChars"),
                        where = { searchIn(gom, me.id, chat.id, chat.group, sealedSeen, readableWords) }, close = { searching = false }) {
                        searching = false
                        asks.quote(it)
                    }
                }
                // It floats over the chat, as the pages' does: a row of its own would push the messages up (and cut the wallpaper).
                note?.let { Toast(it, Modifier.align(Alignment.BottomCenter)) }
            }
            if (chat.group && secret) {
                GroupKeysBar(group, limits, letIn = { scope.launch(Dispatchers.IO) { catchUp(listOf(it)) } }, approve = { person, number ->
                    scope.launch(Dispatchers.IO) {
                        gom.e2e?.take(person, number)
                        catchUp()
                    }
                }, restart = {
                    scope.launch(Dispatchers.IO) {
                        gom.e2e?.restart(me.id, chat.home)
                        catchUp()
                    }
                })
            }
            val writable = !(shut || (secret && !sealable && !asking) || (chat.announcements && !me.owner) ||
                (chat.kind == "direct" && chat.peerId == null) || state.gone)
            val waiting = safety?.waiting?.takeIf { sealable }
            if (waiting != null) {
                KeyChanged(titleOf(chat), waiting) {
                    scope.launch(Dispatchers.IO) {
                        gom.e2e?.approve(me.id, chat.id, waiting)
                        safety = gom.e2e?.safety(me.id, chat.id)
                    }
                }
            }
            if (stuck && chat.kind == "direct") {
                StuckKeys {
                    scope.launch(Dispatchers.IO) {
                        gom.e2e?.restart(me.id, chat.id)
                        stuck = gom.e2e?.sync(me.id, chat.id)?.stuck == true
                        open.words.again()
                    }
                }
            }
            when {
                shut -> NoComposer(words.threads.closedNote)
                // An encrypted chat this app cannot seal for takes nothing from here (E2E-38).
                secret && !sealable && !asking -> NoComposer(words.say(Failure("chat_encrypted")))
                chat.announcements && !me.owner -> NoComposer(words.chat.ownerOnlyPost)
                chat.kind == "direct" && chat.peerId == null -> NoComposer(words.chat.peerDeletedNote)
                // Until it is known that the chat takes readable words, the keyboard learns nothing of them (MSG-68).
                !state.gone -> NoLearning(readable != Readable.YES) {
                    // A one-to-one chat has no mentions (MSG-23).
                    val mentioning = if (chat.group) rememberMentioning(writing, open.members) else null
                    mentioning?.let { MentionList(it, gom.pictures) }
                    // While a changed key waits, what was typed stays (E2E-59).
                    Composer(writing, me.id, upLast = { drawn?.lastOrNull(::editable) }, send = ::submit,
                        attach = attach, recorder = recorder, smile = panel.smile(),
                        mentioning = mentioning, held = waiting != null || stuck || (chat.group && secret && group.stopped))
                }
            }
            if (writable && panel.open) PickerPanel(gom, me.id, panel, sticker = ::stick, emoji = { emoji ->
                writing.insert(emoji)
                gom.recents.usedEmoji(me.id, emoji)
            }, manage = myStickers)
        }
    }

    fun message(id: String?) = drawn?.firstOrNull { it.id == id && !it.deleted }
    message(menu)?.let { message ->
        val may = May(answer = !chat.announcements && !shut, edit = !shut && editable(message),
            thread = chat.group && chat.thread == null && message.state == null && message.notice == null,
            remove = message.senderId != me.id && chat.group && (chat.role == "leader" || (me.owner && me.twoStep)),
            // A message with one picture or file offers to save it (MED-3).
            save = message.state == null &&
                message.attachments.singleOrNull()?.let { it.id != null && !it.removed && !it.shut } == true,
            // Nothing of your own, nor of the announcements; an encrypted one only once it has opened here (RPT-2, E2E-52).
            report = message.senderId != me.id && !chat.announcements && message.notice == null && !message.sealed,
            // In the announcements only the owner pins, as only the owner posts.
            pinned = open.pins.any { it.id == message.id }.takeIf { message.state == null && message.notice == null && (!chat.announcements || me.owner) },
            forward = forwards != null && forwardable(message))
        MessageMenu(message, me.id, reactions, may, close = { menu = null }, chosen = { choice ->
            menu = null
            when (choice) {
                is Choose.React -> react(message.id, choice.emoji)
                Choose.Reply -> writing.answer(message, limits.number("quoteChars"))
                Choose.Thread -> threads.start(message.id)
                Choose.Edit -> writing.edit(message)
                Choose.Copy -> {
                    device.getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText("Gom", message.body))
                    note = words.chat.copied
                }
                Choose.Save -> message.attachments.singleOrNull()?.let(files.save)
                Choose.Forward -> {
                    passingPicture = null
                    passing = message.id
                }
                Choose.Recall -> ask { actions.recall(message.id) }
                Choose.Hide -> ask { actions.hide(message.id) }
                Choose.Remove -> ask { actions.remove(message.id) }
                Choose.Report -> report(message)
                // The server tells everyone; asked for here too, so that it does not wait for that.
                is Choose.Pin -> ask { actions.pin(message.id, choice.on).also { open.loadPins() } }
            }
        })
    }
    if (adding) Sheet(words.chat.attach, { adding = false }, menu = true) {
        Choice(words.chat.picturesAndVideos, ICON_IMAGE) { adding = false; pickPictures() }
        Choice(words.chat.attach, ICON_ATTACH) { adding = false; pickFiles() }
    }
    pack?.let { code ->
        PackSheet(gom, code, limits, canSend = !chat.announcements || me.owner, send = { stick(it); pack = null }, edit = myStickers,
            close = { pack = null })
    }
    message(named)?.takeIf { it.reactions.isNotEmpty() }?.let { message ->
        Reactors(message, me.id, gom.pictures, ::avatarOf, remove = { named = null; ask { actions.react(message.id, null) } }, close = { named = null })
    }
    viewing?.let { at ->
        val shown = viewable(drawn.orEmpty() + open.pending)
        // Taken back, removed or run out while it was open: the viewer closes (MED-23).
        if (shown.none { it.id == at }) {
            LaunchedEffect(at) { if (state.messages != null) viewing = null }
        } else {
            PictureViewer(shown, at, moved = { viewing = it }, gom.attachments,
                name = { if (it.senderId == me.id) words.common.you else it.senderName },
                goTo = { viewing = null; open.sought = it.id }, close = { viewing = null },
                forward = if (forwards == null) null else { viewed ->
                    passingPicture = viewed.id
                    passing = viewed.message.id
                    viewing = null
                })
        }
    }
    val passed = message(passing)
    if (forwards != null && passed != null && forwardable(passed)) {
        val kept = passed.attachments.filter { it.id != null && !it.removed && !it.shut }
        val what = passingPicture?.let { id -> Passing("", kept.filter { it.id == id }, null) } ?: Passing(passed.body, kept, passed.sticker)
        // Out of an encrypted chat, what goes where the server can read it is asked about first (E2E-76).
        ForwardSheet(gom, what, forwards.chats, me.owner, limits, passingNow, close = { passing = null },
            readable = forwards.readable.takeIf { secret || passed.envelope != null }) { targets, added ->
            if (passingNow) return@ForwardSheet
            passingNow = true
            note = null
            scope.launch {
                val results = withContext(Dispatchers.IO) {
                    val all = mutableListOf<Pair<String, Passed>>()
                    for ((id, name) in targets) {
                        val result = forwards.send(what, id, added)
                        if (result == Passed.SignedOut) break
                        all.add(name to result)
                    }
                    all
                }
                passingNow = false
                passing = null
                note = forwardReport(results, words, limits).ifEmpty { null }
            }
        }
    }
}

/**
 * Where [chat] is searched, judged afresh each time: the words go to the server only for a chat known to take readable ones
 * (E2E-8). Blocks.
 */
private fun searchIn(gom: Gom, me: String, chat: String, group: Boolean, sealedSeen: Boolean, readable: ReadableWords): SearchIn =
    when (if (sealedSeen) Readable.NO else readable.judge(chat)) {
        Readable.YES -> SearchIn.Server
        Readable.UNKNOWN -> SearchIn.Nowhere(Failure("network"))
        Readable.NO -> {
            val e2e = gom.e2e?.takeIf { it.holds(me) }
            if (e2e == null) SearchIn.Nowhere(Failure("chat_encrypted")) else SearchIn.Device { message ->
                val envelope = message.envelope
                when {
                    envelope != null ->
                        (e2e.open(me, chat, message.senderId, message.clientId, envelope, group)?.content as? Content.Words)?.text
                    message.sealed -> null
                    else -> message.body
                }
            }
        }
    }

/** A verified person's changed key: the number with the new one, and the way to take it where that is here (E2E-59). */
@Composable
internal fun KeyChanged(name: String, number: String, approve: (() -> Unit)?) {
    val words = LocalWords.current
    val look = LocalLook.current
    Column(Modifier.fillMaxWidth().background(look.colour(look.pair.surface)).padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        BasicText(words.safety.waiting(name), Modifier.semantics { liveRegion = LiveRegionMode.Assertive }, style = style(look.pair.text, 14))
        BasicText(laidOut(number), style = style(look.pair.text, 16, FontWeight.SemiBold))
        if (approve != null) Button(words.safety.approve, act = approve)
        else BasicText(words.groupKeys.approveInDirect(name), style = style(look.pair.muted, 14))
    }
}

/** Above the message field of a one-to-one chat whose keys are broken, with the way on (E2E-89). */
@Composable
private fun StuckKeys(restart: () -> Unit) {
    val words = LocalWords.current
    val look = LocalLook.current
    Column(Modifier.fillMaxWidth().background(look.colour(look.pair.surface)).padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        BasicText("${words.groupKeys.chatKeysStuck} ${words.groupKeys.restartToGoOn}",
            Modifier.semantics { liveRegion = LiveRegionMode.Polite }, style = style(look.pair.text, 14))
        StartAgain(trusting = false, restart)
    }
}

/** What just happened, above the message field, for a moment (MSG-57). */
@Composable
private fun Toast(text: String, modifier: Modifier) {
    val look = LocalLook.current
    Box(modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 10.dp), contentAlignment = Alignment.Center) {
        BasicText(text, Modifier.clip(RoundedCornerShape(16.dp)).background(look.colour(look.pair.tint)).padding(horizontal = 14.dp, vertical = 8.dp)
            .semantics { liveRegion = LiveRegionMode.Polite }, style = style(look.pair.tintText, 14))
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
private fun Header(chat: Conversation, gom: Gom, back: () -> Unit, info: () -> Unit, groupCard: () -> Unit,
    person: (String) -> Unit, call: (() -> Unit)?,
    video: (() -> Unit)?, threads: ThreadsHere) {
    val words = LocalWords.current
    val look = LocalLook.current
    Row(Modifier.topBar().padding(4.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(2.dp)) {
        Box(
            Modifier.size(48.dp).clip(CircleShape).clickable(role = Role.Button, onClick = back).semantics { contentDescription = words.common.back },
            contentAlignment = Alignment.Center,
        ) { Icon(look.colour(look.pair.text), BACK) }
        val name = titleOf(chat)
        // In a one-to-one chat the name and picture open the other person's card (CON-10); else a group's card (GRP-19).
        val peer = chat.peerId.takeIf { chat.kind == "direct" }
        if (chat.thread != null) Column(Modifier.weight(1f).padding(start = 4.dp)) {
            BasicText(name, Modifier.semantics { heading() }, style = barTitle(), maxLines = 1, overflow = TextOverflow.Ellipsis)
            BasicText(threads.groupName, style = style(look.pair.muted, 13), maxLines = 1, overflow = TextOverflow.Ellipsis)
        } else Row(Modifier.weight(1f).heightIn(min = 48.dp)
            .clickable(role = Role.Button, onClickLabel = words.chat.info.takeIf { peer == null }) { if (peer != null) person(peer) else if (chat.group) groupCard() else info() },
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Avatar(chat, gom.pictures, 44.dp)
            Column(Modifier.weight(1f)) {
                BasicText(name, Modifier.semantics { heading() }, style = barTitle(), maxLines = 1, overflow = TextOverflow.Ellipsis)
                // A group is named with its size (MSG-54), a person with their Gom ID.
                val under = if (chat.group) words.common.members(chat.memberCount) else chat.peerGomId?.let { "@$it" }
                under?.let { BasicText(it, style = style(look.pair.muted, 13), maxLines = 1, overflow = TextOverflow.Ellipsis) }
            }
        }
        call?.let {
            Box(
                Modifier.size(48.dp).clip(CircleShape).clickable(role = Role.Button, onClick = it).semantics { contentDescription = words.calls.call },
                contentAlignment = Alignment.Center,
            ) { Icon(look.colour(look.pair.text), PHONE) }
        }
        video?.let {
            Box(
                Modifier.size(48.dp).clip(CircleShape).clickable(role = Role.Button, onClick = it)
                    .semantics { contentDescription = words.calls.videoCall },
                contentAlignment = Alignment.Center,
            ) { Icon(look.colour(look.pair.text), *VIDEO) }
        }
        threads.close?.let { close ->
            val shut = chat.thread?.closed == true
            HeaderButton(if (shut) words.threads.reopen else words.threads.close, if (shut) ICON_UNLOCK else ICON_LOCK) { close(!shut) }
        }
        if (chat.group && chat.thread == null) threads.rooms?.let { HeaderButton(words.rooms.title, ICON_ROOMS, act = it) }
        if (chat.group && chat.thread == null || chat.thread != null) {
            val unread = threads.all.sumOf { it.unread }
            Box {
                HeaderButton(words.threads.title, ICON_THREADS, act = threads.list)
                if (unread > 0) BasicText(if (unread > 99) "99+" else unread.toString(),
                    Modifier.align(Alignment.TopEnd).clip(CircleShape).background(look.colour(look.pair.badge))
                        .semantics { contentDescription = words.chat.unreadCount(unread) }.padding(horizontal = 6.dp),
                    style = style(Colours.onBtn, 13, FontWeight.SemiBold, TextAlign.Center))
            }
        }
        // A thread has no information of its own: its group's is the group's.
        if (chat.thread == null) HeaderButton(words.chat.info, INFO, act = info)
    }
}

@Composable
private fun HeaderButton(label: String, icon: Array<out String>, act: () -> Unit) {
    val look = LocalLook.current
    Box(Modifier.size(48.dp).clip(CircleShape).clickable(role = Role.Button, onClick = act).semantics { contentDescription = label },
        contentAlignment = Alignment.Center) { Icon(look.colour(look.pair.text), *icon) }
}

/** A group's screen's threads, or a thread's: [close] is there for who may close it or open it again (THR-6). */
class ThreadsHere(val all: List<GroupThread> = emptyList(), val groupName: String = "", val open: (String) -> Unit = {},
    val list: () -> Unit = {}, val start: (rootMessage: String) -> Unit = {}, val close: ((closed: Boolean) -> Unit)? = null,
    /** The list, from the headphones button; null where this phone has no rooms. */
    val rooms: (() -> Unit)? = null,
    /** The way into the room of this name while someone is in it (THR-23). */
    val join: (room: String) -> (() -> Unit)? = { null })

/** How long a message gone to stays outlined (`chat/search.tsx`). */
private const val FOUND_MS = 2500L

@Composable
private fun Messages(rows: List<ThreadRow>, context: RowsContext, chat: Conversation, hasOlder: Boolean, loading: Boolean, fetched: Boolean,
    sought: String?, found: () -> Unit, older: () -> Unit, read: (Long) -> Unit, mention: String?, mentionSeen: () -> Unit,
    toMention: () -> Unit) {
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
    // The message a quote goes to, once it is here (MSG-29).
    var lit by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(sought, shown) {
        val at = shown.indexOfFirst { it is ThreadRow.Said && it.message.id == sought }
        if (at >= 0) {
            list.scrollToItem(at)
            list.layoutInfo.visibleItemsInfo.firstOrNull { it.index == at }?.let { item ->
                list.scroll { scrollBy(-(list.layoutInfo.viewportSize.height - item.size) / 2f) }
            }
            lit = sought
            found()
        }
    }
    LaunchedEffect(lit) {
        if (lit == null) return@LaunchedEffect
        delay(FOUND_MS)
        lit = null
    }
    // What is newer than this when the chat was shown has just arrived, and rises in (the web's `.fresh`).
    var had by remember { mutableStateOf<Long?>(null) }

    val newest = rows.maxOfOrNull(::seqOf) ?: 0L
    if (placed && had == null) SideEffect { had = newest }
    var seen by rememberSaveable { mutableLongStateOf(0) }
    if (atEnd) SideEffect { seen = maxOf(seen, newest) }
    // Read is: this chat open, the app in front, and its newest message on screen (MSG-20).
    var front by remember { mutableStateOf(false) }
    LifecycleResumeEffect(chat.id) {
        front = true
        onPauseOrDispose { front = false }
    }
    // Nor with another window over this one, a bubble's for one.
    val onTop = LocalOnTop.current
    LaunchedEffect(front, onTop, atEnd, newest, placed) { if (front && onTop && atEnd && placed && newest > 0) read(newest) }

    // Once the message that mentions you is in view, there is nothing left to point to (MSG-26).
    val mentionKey = shown.firstOrNull { it is ThreadRow.Said && it.message.id == mention }?.key
    val inView by remember(list, mentionKey) { derivedStateOf { list.layoutInfo.visibleItemsInfo.any { it.key == mentionKey } } }
    if (mention != null && placed && inView) SideEffect(mentionSeen)

    Box(Modifier.fillMaxSize()) {
        LazyColumn(Modifier.fillMaxSize().testTag(THREAD).anyPressClosesKeyboard(), state = list, reverseLayout = true,
            contentPadding = PaddingValues(start = 12.dp, end = 12.dp, top = 12.dp, bottom = TYPING_ROOM), verticalArrangement = Arrangement.spacedBy(2.dp, Alignment.Top)) {
            items(shown, key = { it.key }, contentType = { it::class }) { row ->
                val arrived = had?.let { seqOf(row) > it } == true
                Box(Modifier.comesIn(arrived, 180, from = 6.dp)) {
                    CompositionLocalProvider(LocalLit provides lit) { ThreadRowView(row, context) }
                }
            }
            if (hasOlder) item(key = "older") {
                Box(Modifier.fillMaxWidth().padding(bottom = 8.dp), contentAlignment = Alignment.Center) {
                    Box(Modifier.widthIn(max = 280.dp)) { Button(words.chat.older, secondary = true, enabled = !loading, act = older) }
                }
            }
        }
        DayInView(shown, list, Modifier.align(Alignment.TopCenter))
        if (mention != null && !inView) ToMention(Modifier.align(Alignment.TopEnd), toMention)
        if (!atEnd) {
            ToNewest(Modifier.align(Alignment.BottomEnd), list)
            val below = if (seen == 0L) 0 else rows.count { it is ThreadRow.Said && !it.mine && it.message.seq > seen }
            if (below > 0) NewBelow(below, Modifier.align(Alignment.BottomCenter), list)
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

/** The way to the first unread message that mentions you (MSG-26). */
@Composable
private fun ToMention(modifier: Modifier, act: () -> Unit) {
    val look = LocalLook.current
    val said = LocalWords.current.chat.toMention
    Box(
        modifier.padding(8.dp).size(40.dp).clip(CircleShape).background(look.colour(Colours.gold)).clickable(role = Role.Button, onClick = act)
            .semantics { contentDescription = said },
        contentAlignment = Alignment.Center,
    ) { BasicText("@", style = style(Colours.viewerBar, 20, FontWeight.SemiBold, TextAlign.Center)) }
}

/** The "seen" line as it is to be drawn: the reader's picture in a chat of two, the first faces and how many in a group. */
private fun seenMark(messages: List<ThreadMessage>, open: OpenThread, chat: Conversation, me: String, words: Words): SeenMark? {
    val seen = seen(messages, open.pending, open.reads, me) ?: return null
    val readers = seenReaders(seen.readers, open.members, chat.peerId, chat.peerName, chat.avatar, chat.group) ?: return null
    return SeenMark(seen.message.id, if (chat.group) words.chat.seenBy(seen.readers.size) else words.chat.seen, readers)
}

/** The names and pictures of [ids]; null until a group's members are here, so that no face is drawn as unknown (UX-22). */
internal fun seenReaders(ids: List<String>, members: List<Member>, peerId: String?, peerName: String?, peerAvatar: String?,
    group: Boolean): List<Pair<String, String?>>? {
    if (group && members.isEmpty()) return null
    return ids.map { id ->
        val member = members.firstOrNull { it.id == id }
        if (id == peerId) peerName.orEmpty() to peerAvatar else (member?.name ?: "?") to member?.avatar
    }
}

/** The day of what is at the top while reading further up, standing there as the web's day line does. */
@Composable
private fun DayInView(shown: List<ThreadRow>, list: LazyListState, modifier: Modifier) {
    val rows by rememberUpdatedState(shown)
    val day by remember(list) {
        derivedStateOf {
            // The list is drawn from the bottom up: the last in view is at the top, and its day's line is further on.
            val top = list.layoutInfo.visibleItemsInfo.lastOrNull()?.index ?: return@derivedStateOf null
            if (rows.getOrNull(top) is ThreadRow.Day) null
            else (top + 1 until rows.size).firstNotNullOfOrNull { rows[it] as? ThreadRow.Day }?.label
        }
    }
    // Said already by the line itself, so not again.
    day?.let { Box(modifier.padding(top = 4.dp).clearAndSetSemantics {}) { DayPill(it) } }
}

/** The way back to the newest, in the corner (MSG-43). */
@Composable
private fun ToNewest(modifier: Modifier, list: LazyListState) {
    val said = LocalWords.current.chat.toLatest
    val look = LocalLook.current
    val scope = rememberCoroutineScope()
    Box(
        modifier.padding(end = 14.dp, bottom = 12.dp).size(40.dp).shadow(4.dp, CircleShape).background(look.colour(look.pair.surface))
            .border(1.dp, look.colour(look.pair.border), CircleShape).clickable(role = Role.Button) { scope.launch { list.scrollToItem(0) } }
            .semantics { contentDescription = said },
        contentAlignment = Alignment.Center,
    ) { Icon(look.colour(look.pair.text), DOWN, size = 20.dp) }
}

/** How many have arrived below, and the way to them (MSG-43). */
@Composable
private fun NewBelow(below: Int, modifier: Modifier, list: LazyListState) {
    val words = LocalWords.current
    val look = LocalLook.current
    val scope = rememberCoroutineScope()
    val shape = RoundedCornerShape(16.dp)
    val said = words.chat.newBelow(below)
    Row(
        modifier.padding(bottom = 8.dp).heightIn(min = 36.dp).shadow(4.dp, shape).background(look.colour(look.pair.btn))
            .clickable(role = Role.Button) { scope.launch { list.scrollToItem(0) } }
            .semantics(mergeDescendants = true) { contentDescription = said }.padding(horizontal = 14.dp),
        horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(look.colour(Colours.onBtn), DOWN, size = 16.dp)
        BasicText(said, style = style(Colours.onBtn, 14, FontWeight.SemiBold))
    }
}
