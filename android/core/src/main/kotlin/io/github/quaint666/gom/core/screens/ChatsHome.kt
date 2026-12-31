package io.github.quaint666.gom.core.screens

import io.github.quaint666.gom.core.rooms.AudioRoom
import io.github.quaint666.gom.core.chats.RoomsApi
import androidx.compose.runtime.collectAsState
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.compose.rememberLauncherForActivityResult
import android.content.pm.PackageManager
import android.Manifest
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.ime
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
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.snapshots.Snapshot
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
import io.github.quaint666.gom.core.Answer
import io.github.quaint666.gom.core.Failure
import io.github.quaint666.gom.core.Gom
import io.github.quaint666.gom.core.Me
import io.github.quaint666.gom.core.chats.ChatList
import io.github.quaint666.gom.core.chats.ThreadsApi
import io.github.quaint666.gom.core.chats.find
import io.github.quaint666.gom.core.contacts.ReportTarget
import io.github.quaint666.gom.core.contacts.ReportedSealed
import io.github.quaint666.gom.core.e2e.Envelope64
import io.github.quaint666.gom.core.e2e.Opened
import io.github.quaint666.gom.core.e2e.Readable
import io.github.quaint666.gom.core.e2e.ReadableWords
import io.github.quaint666.gom.core.e2e.Sealing
import io.github.quaint666.gom.core.e2e.orSealedBy
import io.github.quaint666.gom.core.live.Live
import io.github.quaint666.gom.core.live.LiveListener
import io.github.quaint666.gom.core.live.PhoneTimers
import io.github.quaint666.gom.core.live.dial
import io.github.quaint666.gom.core.live.watchNetwork
import io.github.quaint666.gom.core.notify.TappedPage
import io.github.quaint666.gom.core.notify.tappedChat
import io.github.quaint666.gom.core.notify.tappedPage
import io.github.quaint666.gom.core.number
import io.github.quaint666.gom.core.say
import io.github.quaint666.gom.core.settings.SettingsApi
import io.github.quaint666.gom.core.thread.Attached
import io.github.quaint666.gom.core.thread.Forwarder
import io.github.quaint666.gom.core.thread.Outbox
import io.github.quaint666.gom.core.thread.Passed
import io.github.quaint666.gom.core.thread.Passing
import io.github.quaint666.gom.core.thread.Quote
import io.github.quaint666.gom.core.thread.Reads
import io.github.quaint666.gom.core.thread.Reporting
import io.github.quaint666.gom.shared.Colours
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONException
import org.json.JSONObject
import java.util.concurrent.ConcurrentHashMap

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
private const val CLOCK_MS = 30_000L

/** Whether a frame says that something beside the chats is to be read again: [what] is its type. */
private fun isNews(text: String, what: String): Boolean = try {
    JSONObject(text).opt("t") == what
} catch (_: JSONException) {
    false
}

private fun isConversationNews(text: String): Boolean = try {
    JSONObject(text).opt("t") == "conversations"
} catch (_: JSONException) {
    false
}

/** The socket and the list it feeds, one pair for as long as the person's chats are on screen. */
private class Chats(private val gom: Gom, me: Me) : AutoCloseable {
    private val timers = PhoneTimers()
    private val owner = me.id
    /** How often the server has said there is news of the account. */
    var news by mutableIntStateOf(0)
        private set
    /** How often the friend lists may have changed: the server said so, or the socket was away. */
    var friendNews by mutableIntStateOf(0)
    /** How often the server has said that conversations or who is in them changed, or may have while unheard (GRP-22). */
    var changes by mutableIntStateOf(0)
        private set

    /** The socket has said how it stands, connected or not: what it asks again on connecting waits for that (PLT-57). */
    var settled by mutableStateOf(false)
        private set
    @Volatile
    var up = false
        private set
    private var readied = false
    @Volatile
    private var listAnswer: String? = null

    /** No answer from the socket in time: what waited is asked for without it. One that connected says so itself. */
    fun settle() {
        if (!up) settled = true
    }

    /** Off the screen: the socket stops, and what is asked on coming back waits for it again. */
    fun stop() {
        live.stop()
        up = false
        settled = false
    }

    val reporting = Reporting { path, body -> gom.http.send("POST", path, body).ok }
    /** The conversation on screen, which the socket's frames also go to. */
    @Volatile
    var thread: OpenThread? = null
        private set

    /** A conversation as it is opened: read afresh each time. */
    /** How far the others had each chat when it was last open, so that "seen" does not arrive after the messages. */
    private val wasRead = HashMap<String, Reads>()

    /** What did not open of each chat, so that it is drawn as that at once the next time (UX-22). */
    private val shut = java.util.concurrent.ConcurrentHashMap<String, MutableSet<Locked>>()
    fun shutIn(chat: String): MutableSet<Locked> = shut.getOrPut(chat) { mutableSetOf() }

    fun show(chat: String): OpenThread {
        thread?.let { wasRead[it.chat] = it.reads }
        return open(chat)
    }

    /** How often the server has said that a group's audio rooms changed. */
    var roomNews by mutableIntStateOf(0)
        private set

    /** How often a thread may have changed: something came for a chat that is not a row of the list. */
    var threadNews by mutableIntStateOf(0)
        private set

    private fun open(chat: String): OpenThread = OpenThread(gom, chat, owner, wasRead[chat] ?: Reads(),
        list.state.chats?.find(chat)?.home ?: chat, shutIn(chat)).also {
        it.pending = outbox.pending(chat)
        thread = it
    }

    private val retries = PhoneTimers()
    private val work = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    /** One at a time, so that messages are kept in the order they were written. */
    private val kept = Dispatchers.IO.limitedParallelism(1)
    /** Asked before anything readable is sent (E2E-38). */
    val readable: ReadableWords = ReadableWords(gom.kept, { gom.client.kept()?.let { it.limits["encryption"] == true } },
        { id -> list.state.chats?.find(id) ?: gom.keptRow(id) }, { gom.http.get(it) })
    val outbox: Outbox = Outbox(me.id, me.displayName, gom.chats, retries, ::post,
        sent = ::sent, changed = ::waiting, readable = readable::judge, begins = ::begins) { chat, clientId, content, replyTo, files ->
        // The announcements are never sealed, and a chat this phone does not know the kind of is not guessed at.
        val row = list.state.chats?.find(chat)
        if (row == null || row.announcements) Sealing.Refused("chat_encrypted")
        else {
            val sealing = gom.e2e?.seal(owner, chat, clientId, content, replyTo, files, group = row.group)
                ?: Sealing.Refused("chat_encrypted")
            // A group's first keys may have just been made: nothing readable goes there from now on.
            if (row.group && sealing is Sealing.Done) readable.sealed(chat)
            sealing
        }
    }

    private fun begins(chat: String): Boolean = gom.begins(owner, list.state.chats?.find(chat) ?: gom.keptRow(chat))

    /** How what is sent to [chat] now would go: one whose first send makes its keys takes nothing readable already (E2E-107). */
    private fun way(chat: String): Readable = readable.judge(chat).orSealedBy { begins(chat) }

    private fun post(chat: String, body: String): Answer {
        val answer = gom.http.send("POST", "/api/conversations/${chat.filter { it.isLetterOrDigit() || it == '-' }}/messages", body)
        if (answer.error == "chat_encrypted") readable.sealed(chat)
        return answer
    }

    /** Says that this person is typing in [chat] (MSG-22). */
    fun typing(chat: String) {
        work.launch { live.send(JSONObject().put("t", "typing").put("c", chat).toString()) }
    }

    fun send(chat: String, body: String, reply: Quote?, mentions: List<String>) {
        work.launch(kept) {
            // The pictures that are up go with it; a second tap finds the tray empty.
            val files = gom.tray.ready(owner, chat).orEmpty()
            if (body.isEmpty() && files.isEmpty()) return@launch
            val flush = outbox.hold(chat, body, reply, files, mentions = mentions)
            gom.tray.sent(files)
            work.launch { flush() }
        }
    }

    /** A sticker goes at once, by itself, behind what is still on its way (MED-11). */
    fun sendSticker(chat: String, code: String, reply: Quote?) {
        work.launch(kept) {
            val flush = outbox.hold(chat, "", reply, sticker = code)
            work.launch { flush() }
        }
    }

    private var voices: AutoCloseable? = null

    /**
     * A voice message goes by itself once it is up: its send was tapped (MSG-48). Only after the outbox has put back what it kept,
     * so that none is there twice.
     */
    fun sendVoices() {
        if (voices == null) voices = gom.tray.listen(::voicesUp)
        voicesUp()
    }

    private fun voicesUp() {
        work.launch(kept) {
            gom.tray.takeVoices(owner) { chat, voice -> outbox.hold(chat, "", null, listOf(voice)) }
                .forEach { flush -> work.launch { flush() } }
        }
    }

    private val forwarder = Forwarder(outbox, { target, from ->
        gom.http.send("POST", "/api/conversations/${target.filter { it.isLetterOrDigit() || it == '-' }}/attachments/copy",
            JSONObject().put("from", from).toString())
    }, ::way, resend = ::resend)

    /** A file passed on by way of this phone: fetched, opened where sealed, and sent up as one picked for [target] (E2E-97). */
    private fun resend(target: String, file: Attached): Answer {
        val id = file.id ?: return Answer(0, "")
        gom.attachments.hold(file)
        // A video's still picture goes with it; without one it is passed on all the same.
        val still = if (file.kind == "video" && file.sealed?.let { it.t != null } != false) {
            gom.attachments.fetch(id, small = true)?.bytes
        } else null
        var answer = Answer(0, "")
        gom.attachments.stream(id, play = false) { _, bytes ->
            answer = gom.tray.passOn(owner, target, file.name.orEmpty(), bytes, still)
            true
        }
        return answer
    }

    /** Whether [chat] takes readable things, so that what leaves an encrypted chat for it is warned about (E2E-76). Blocks. */
    fun takesReadable(chat: String): Boolean = way(chat) != Readable.NO

    /** Passes a message on to [chat], with [note] after it (MSG-49). Blocks. */
    fun forward(what: Passing, chat: String, note: String): Passed = forwarder.send(what, chat, note)

    fun retry(clientId: String) {
        work.launch { outbox.retry(clientId) }
    }

    fun discard(clientId: String) {
        work.launch { outbox.drop(clientId) }
    }

    /** The server took a message: into the phone's copies and the list, as if the socket had told of it. */
    private fun sent(chat: String, message: JSONObject) {
        gom.chats.sent(chat, message)
        val number = message.opt("seq") ?: return
        take(JSONObject().put("t", "event").put("c", chat)
            .put("event", JSONObject().put("seq", number).put("kind", "created").put("message", message)).toString())
    }

    private fun waiting(chat: String) {
        val open = thread?.takeIf { it.chat == chat } ?: return
        open.thread.reread()
        open.pending = outbox.pending(chat)
    }

    private fun take(text: String) {
        // Before the thread hears of it, so that what it then opens asks anew.
        if (keysChanged(text)) gom.e2e?.lookAgain()
        list.frame(text)
        thread?.frame(text)
        val frame = try { JSONObject(text) } catch (_: JSONException) { null }
        if (frame?.opt("t") == "rooms") roomNews++
        if (frame?.opt("t") == "event" && list.state.chats?.none { it.id == frame.opt("c") } == true) threadNews++
        heard(text)
    }

    private fun keysChanged(text: String) = try { JSONObject(text).optString("t") == "keys" } catch (_: JSONException) { false }

    /** The server has a message of yours, however this phone hears of it: it is not unsent any more. */
    private fun heard(text: String) {
        val frame = try { JSONObject(text) } catch (_: JSONException) { return }
        val events = frame.optJSONArray("events")?.let { all -> (0 until all.length()).mapNotNull(all::optJSONObject) }
            ?: listOfNotNull(frame.optJSONObject("event"))
        for (event in events) (event.optJSONObject("message")?.opt("clientId") as? String)?.let(outbox::drop)
    }
    val list: ChatList = ChatList(me.id, gom.chats, { gom.http.get("/api/conversations").also { if (it.ok) listAnswer = it.body } }, timers, { live.send(it) },
        { gom.client.kept()?.limits?.number("listPreviewChars") ?: 0 })
    val live: Live = Live(gom.http.dial(), timers, object : LiveListener {
        override fun ready() {
            up = true
            // Whether the server still knows this device and its keys; one removed elsewhere wipes them (E2E-15).
            val first = !readied
            work.launch {
                if (first) gom.e2e?.connected(owner) else gom.e2e?.start(owner)
                thread?.words?.again()
            }
            // The server may have been restarted with other limits, or serve this app no longer.
            // Connected for the first time, the app has only just opened and asked (PLT-57).
            if (readied) gom.client.read() else gom.client.opening()
            readied = true
            list.connected()
            listAnswer?.let { answered -> work.launch { gom.notices.connected(answered) } }
            // Told together: what waits for the socket is asked for once, not once for each.
            Snapshot.withMutableSnapshot {
                friendNews++
                changes++
                settled = true
            }
            // What the others have read and received may have moved while there was no connection.
            thread?.loadReads()
            thread?.loadPins()
            // A conversation that could not be fetched when it was opened is fetched now.
            thread?.takeIf { it.thread.state.failure != null && !it.thread.state.fetched }?.let { open ->
                open.thread.load(list.state.chats?.firstOrNull { it.id == open.chat }?.lastSeq ?: 0)
            }
            // What was written with no connection goes out now, while the app is in front (DLV-14).
            work.launch { outbox.resume() }
        }

        override fun frame(text: String) {
            if (isNews(text, "notices")) news++
            if (isNews(text, "friends")) friendNews++
            take(text)
            if (isConversationNews(text)) changes++
        }

        override fun lost() {
            up = false
            list.lost()
            settled = true
        }

        override fun ended(tooOld: Boolean) {
            if (tooOld) gom.http.refusedAsTooOld()
            list.ended()
        }
    })

    /** Off the screen's thread, as connecting reads the sign-in from the disk. */
    fun reconnect() {
        timers.later(0) { live.retryNow() }
    }

    override fun close() {
        voices?.close()
        outbox.pause()
        work.cancel()
        retries.close()
        list.close()
        live.stop()
        timers.close()
    }
}

/**
 * What a signed-in member sees: their chats, a conversation opened from them, and Settings. [ended]: the server no longer takes the sign-in, or this app.
 */
@Composable
fun ChatsHome(gom: Gom, me: Me, signOut: () -> Failure?, signedOut: () -> Unit, ended: () -> Unit, tapped: String? = null,
    tappedDone: () -> Unit = {}, toPicture: Boolean = false, atPicture: () -> Unit = {}) {
    val words = LocalWords.current
    val scope = rememberCoroutineScope()
    val chats = remember(me.id) { Chats(gom, me) }
    val list = chats.list
    // What the phone kept of the list is there in the first frame (UX-21).
    var state by remember(list) {
        list.restore()
        mutableStateOf(list.state)
    }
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
    LifecycleResumeEffect(open) {
        gom.notices.viewing(open)
        onPauseOrDispose { gom.notices.viewing(null) }
    }

    DisposableEffect(chats) {
        list.listen { state = it }
        onDispose { chats.close() }
    }
    // The socket is held while the app is in front (DLV-12), and replaced when the phone's network changes (DLV-13).
    val app = LocalContext.current.applicationContext
    LifecycleStartEffect(chats) {
        val started = scope.launch(Dispatchers.IO) {
            // Another person's pictures are not this one's to send; what still waits goes on being sent.
            gom.tray.belongTo(me.id)
            gom.voice.belongTo(me.id)
            gom.tray.wake()
            chats.outbox.restore()
            chats.sendVoices()
            list.restore()
            chats.live.start()
        }
        val network = watchNetwork(app) { chats.live.networkChanged() }
        onStopOrDispose {
            started.cancel()
            network.close()
            chats.stop()
            chats.outbox.pause()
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
            chats.thread?.thread?.reread()
            chats.reporting.listed(state.chats.orEmpty())
        }
    }

    val offline = lasting(state.offline)
    // What was typed and not sent, and what it answers, for each chat: kept while the app is, also when Android ends it (MSG-67).
    val writings = rememberSaveable(saver = Writing.SAVER) { mutableMapOf<String, Writing>() }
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
                val shown = remember(chats) { chats.show(chat.id) }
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
