package io.github.quaint666.gom.core.screens

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.Snapshot
import io.github.quaint666.gom.core.Answer
import io.github.quaint666.gom.core.Gom
import io.github.quaint666.gom.core.Me
import io.github.quaint666.gom.core.chats.ChatList
import io.github.quaint666.gom.core.chats.find
import io.github.quaint666.gom.core.e2e.Readable
import io.github.quaint666.gom.core.e2e.ReadableWords
import io.github.quaint666.gom.core.e2e.Sealing
import io.github.quaint666.gom.core.e2e.orSealedBy
import io.github.quaint666.gom.core.live.Holds
import io.github.quaint666.gom.core.live.Live
import io.github.quaint666.gom.core.live.LiveListener
import io.github.quaint666.gom.core.live.PhoneTimers
import io.github.quaint666.gom.core.live.dial
import io.github.quaint666.gom.core.number
import io.github.quaint666.gom.core.thread.Attached
import io.github.quaint666.gom.core.thread.Forwarder
import io.github.quaint666.gom.core.thread.Outbox
import io.github.quaint666.gom.core.thread.Passed
import io.github.quaint666.gom.core.thread.Passing
import io.github.quaint666.gom.core.thread.Quote
import io.github.quaint666.gom.core.thread.Reads
import io.github.quaint666.gom.core.thread.Reporting
import org.json.JSONException
import org.json.JSONObject
import java.util.concurrent.ConcurrentHashMap
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch

/**
 * The socket, the list it feeds and what waits to be sent: one for the person, however many windows show their chats
 * ([Gom.take]).
 */
internal class PersonChats(private val gom: Gom, me: Me) : AutoCloseable {
    private val timers = PhoneTimers()
    val owner = me.id
    /** What is typed and not sent, by chat: one for every window. */
    val writings = mutableMapOf<String, Writing>()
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

    private var starting: Job? = null
    private val holds = Holds(::start, ::stop)

    /** A window of the chats is in front. */
    fun enter() = holds.enter()

    /** A window has gone from the front; with the last, the socket stops and nothing more is sent. */
    fun leave() = holds.leave()

    private fun start() {
        starting = work.launch {
            // Another person's pictures are not this one's to send; what still waits goes on being sent.
            gom.tray.belongTo(owner)
            gom.voice.belongTo(owner)
            gom.tray.wake()
            outbox.restore()
            sendVoices()
            list.restore()
            live.start()
        }
    }

    /** What is asked on coming back waits for the socket again. */
    private fun stop() {
        starting?.cancel()
        live.stop()
        up = false
        settled = false
        outbox.pause()
    }

    val reporting = Reporting { path, body -> gom.http.send("POST", path, body).ok }
    /** The conversation each window has open, which the socket's frames also go to. */
    private val threads = ConcurrentHashMap<Any, OpenThread>()

    /** Every open conversation reads the phone's copy again. */
    fun reread() = threads.values.forEach { it.thread.reread() }

    /** How far the others had each chat when it was last open, so that "seen" does not arrive after the messages. */
    private val wasRead = HashMap<String, Reads>()

    /** What did not open of each chat, so that it is drawn as that at once the next time (UX-22). */
    private val shut = java.util.concurrent.ConcurrentHashMap<String, MutableSet<Locked>>()
    fun shutIn(chat: String): MutableSet<Locked> = shut.getOrPut(chat) { mutableSetOf() }

    /** [chat] as [window] now shows it. */
    fun show(window: Any, chat: String): OpenThread {
        threads[window]?.let { wasRead[it.chat] = it.reads }
        return open(chat).also { threads[window] = it }
    }

    /** [window] shows [opened] no longer; what it has shown since stays. */
    fun hide(window: Any, opened: OpenThread) {
        wasRead[opened.chat] = opened.reads
        threads.remove(window, opened)
    }

    /** How often the server has said that a group's audio rooms changed. */
    var roomNews by mutableIntStateOf(0)
        private set

    /** How often a thread may have changed: something came for a chat that is not a row of the list. */
    var threadNews by mutableIntStateOf(0)
        private set

    /** A conversation as it is opened: read afresh each time. */
    private fun open(chat: String): OpenThread = OpenThread(gom, chat, owner, wasRead[chat] ?: Reads(),
        list.state.chats?.find(chat)?.home ?: chat, shutIn(chat)).also {
        it.pending = outbox.pending(chat)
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
        for (open in threads.values.filter { it.chat == chat }) {
            open.thread.reread()
            open.pending = outbox.pending(chat)
        }
    }

    private fun take(text: String) {
        // Before the thread hears of it, so that what it then opens asks anew.
        if (keysChanged(text)) gom.e2e?.lookAgain()
        list.frame(text)
        threads.values.forEach { it.frame(text) }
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
    /** The list as it now stands, for every window. */
    var state by mutableStateOf(list.state)
        private set

    init {
        list.listen { state = it }
        // What the phone kept of the list is there in the first frame (UX-21).
        list.restore()
    }

    val live: Live = Live(gom.http.dial(), timers, object : LiveListener {
        override fun ready() {
            up = true
            // Whether the server still knows this device and its keys; one removed elsewhere wipes them (E2E-15).
            val first = !readied
            work.launch {
                if (first) gom.e2e?.connected(owner) else gom.e2e?.start(owner)
                threads.values.forEach { it.words.again() }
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
            for (open in threads.values) {
                open.loadReads()
                open.loadPins()
                // A conversation that could not be fetched when it was opened is fetched now.
                if (open.thread.state.failure != null && !open.thread.state.fetched) {
                    open.thread.load(list.state.chats?.firstOrNull { it.id == open.chat }?.lastSeq ?: 0)
                }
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
