package io.github.quaint666.gom.core.send

import io.github.quaint666.gom.core.Answer
import io.github.quaint666.gom.core.GomHttp
import io.github.quaint666.gom.core.e2e.FileKind
import io.github.quaint666.gom.core.e2e.FileRef
import io.github.quaint666.gom.core.e2e.Readable
import io.github.quaint666.gom.core.e2e.SealedPart
import io.github.quaint666.gom.core.e2e.pictureType
import io.github.quaint666.gom.core.e2e.sealBlob
import io.github.quaint666.gom.core.e2e.sealFile
import io.github.quaint666.gom.core.items
import io.github.quaint666.gom.core.number
import io.github.quaint666.gom.core.text
import io.github.quaint666.gom.core.thread.Attached
import io.github.quaint666.gom.core.video.Ready
import io.github.quaint666.gom.core.video.VideoMaker
import io.github.quaint666.gom.core.video.mp4Name
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.net.URLEncoder
import java.util.Base64
import java.util.UUID
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread
import okhttp3.MediaType
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.asRequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import okio.BufferedSink
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/** Where a picture in the tray has got to. [PREPARING]: a video being made ready before it goes up (MED-9). */
enum class Upload { WAITING, PREPARING, SENDING, UP, FAILED }

/** A picture chosen for the next message of a chat. [error] is the server's code; [progress] goes from 0 to 1. */
data class TrayItem(val key: String, val chat: String, val name: String, val state: Upload, val error: String? = null,
    val progress: Float = 0f, val attached: Attached? = null,
    /** A voice message: its send was already tapped, so it goes by itself once it is up, apart from what else waits. */
    val voice: Boolean = false,
    /** A video still to be made ready: the most bytes it may then have, 0 setting no limit. Null for anything else. */
    val videoMost: Long? = null)

/** How many go up at the same time (MED-22). */
private const val AT_ONCE = 2
/** An upload is given up only when nothing has moved for this long (UX-17). */
private const val STILL_SECONDS = 60L
private const val CHUNK = 64 * 1024
/** How far an upload moves before the screen hears of it. */
private const val STEP = 0.05f
private val OCTETS = "application/octet-stream".toMediaType()
private val JPEG = "image/jpeg".toMediaType()

private fun base64(bytes: ByteArray) = Base64.getEncoder().encodeToString(bytes)

/**
 * The pictures and files chosen, voice messages, and what is being passed on, not yet in a message (MED-22, MED-33): each
 * copied into [folder], a private one that no backup reaches,
 * so that the screen turning, leaving the app or Android ending it loses none. [upload] sends up what waits; [kick] asks for it to
 * be run, which the app does as a background job of Android. Blocks: never on the main thread.
 */
class Tray(private val http: GomHttp, private val folder: File, private val video: VideoMaker? = null) {
    /** [passing]: one being passed on, which its caller sends at once; it is in no chat's tray and is not kept. */
    private class Entry(val owner: String, var item: TrayItem, val passing: Boolean = false)

    private val index = File(folder, "tray.json")
    private val entries: MutableList<Entry> by lazy { read() }
    private val listeners = CopyOnWriteArrayList<() -> Unit>()
    private val run = Any()
    /** One video is made ready at a time: a phone has few encoders. */
    private val making = Any()
    private var running = false

    @Volatile
    private var stopped = false

    /**
     * Whether readable bytes may go up to a chat (E2E-38), asked before each upload; the app sets it. A chat that takes none gets
     * everything sealed (E2E-73).
     */
    var judge: (String) -> Readable = { Readable.YES }

    /** Makes a picture ready to be sealed; the app sets it. */
    var picture: (ByteArray, String) -> Prepared = { _, _ -> Prepared.Refused("chat_encrypted") }

    /** Makes a video or a file ready to be sealed: the file, its name and its still picture; the app sets it. */
    var media: (File, String, File) -> ReadyFile = { _, _, _ -> ReadyFile.Refused("chat_encrypted") }

    /**
     * Why nothing can be sealed for [owner]'s chat, as a code, or null when it can; asked before a file is read or a video made
     * ready. The app sets it.
     */
    var seals: (owner: String, chat: String) -> String? = { _, _ -> "chat_encrypted" }

    /** Asks for [upload] to be run. */
    var kick: () -> Unit = { thread { upload() } }

    fun listen(changed: () -> Unit): AutoCloseable {
        listeners.add(changed)
        return AutoCloseable { listeners.remove(changed) }
    }

    /** [owner]'s pictures waiting in [chat], in the order chosen. */
    @Synchronized
    fun items(owner: String, chat: String): List<TrayItem> =
        entries.filter { !it.passing && it.owner == owner && it.item.chat == chat }.map { it.item }

    /** The file of a waiting one, for its preview. */
    fun file(key: String): File = File(folder, key)

    /** The still picture of a waiting video, once it has been made ready. */
    fun still(key: String): File = File(folder, "$key.jpg")

    private fun made(key: String): File = File(folder, "$key.mp4")

    private fun erase(key: String) {
        file(key).delete()
        still(key).delete()
        made(key).delete()
    }

    /**
     * Copies what was chosen into the tray. One over [most] bytes is not kept and says so; [most] of 0 sets no limit.
     * True when it is kept to be sent up. A video ([isVideo]) is kept whole however large, and [most] is what it may have once
     * it has been made ready.
     */
    fun add(owner: String, chat: String, name: String, most: Long, source: InputStream, voice: Boolean = false,
        isVideo: Boolean = false): Boolean {
        val copied = if (isVideo) 0 else most
        val key = UUID.randomUUID().toString()
        folder.mkdirs()
        val fits = try {
            file(key).outputStream().use { out ->
                val buffer = ByteArray(CHUNK)
                var written = 0L
                while (copied <= 0 || written <= copied) {
                    val read = source.read(buffer)
                    if (read < 0) break
                    out.write(buffer, 0, read)
                    written += read
                }
                copied <= 0 || written <= copied
            }
        } catch (_: IOException) {
            file(key).delete()
            fail(owner, chat, name, "invalid_attachment")
            return false
        }
        if (!fits) {
            file(key).delete()
            fail(owner, chat, name, "too_large")
            return false
        }
        put(owner, TrayItem(key, chat, name, Upload.WAITING, voice = voice, videoMost = most.takeIf { isVideo }))
        wake()
        return true
    }

    /**
     * Sends a file into a chat at once, as one picked for it would go, and keeps nothing of it: passing on (E2E-97). [poster] is
     * a video's still picture. The answer is the server's kind: the upload as the outbox keeps one, or why not; status 0 when it
     * would wait. Blocks.
     */
    fun passOn(owner: String, chat: String, name: String, source: InputStream, poster: ByteArray? = null): Answer {
        val key = UUID.randomUUID().toString()
        synchronized(this) { entries.add(Entry(owner, TrayItem(key, chat, name, Upload.SENDING), passing = true)) }
        return try {
            folder.mkdirs()
            file(key).outputStream().use { source.copyTo(it) }
            poster?.let { still(key).writeBytes(it) }
            send(key)
            val item = synchronized(this) { entries.firstOrNull { it.item.key == key }?.item }
            val attached = item?.attached
            when {
                attached != null -> Answer(201, attached.json().toString())
                item?.state == Upload.FAILED -> Answer(400, JSONObject().put("error", item.error).toString())
                else -> Answer(0, "")
            }
        } catch (_: IOException) {
            Answer(0, "")
        } finally {
            synchronized(this) { entries.removeAll { it.item.key == key } }
            erase(key)
        }
    }

    /** One that cannot be sent: it stays, saying why, until it is removed. */
    fun fail(owner: String, chat: String, name: String, code: String) =
        put(owner, TrayItem(UUID.randomUUID().toString(), chat, name, Upload.FAILED, code))

    fun remove(key: String) = drop { it.item.key == key }

    fun retry(key: String) {
        synchronized(this) {
            val entry = entries.firstOrNull { it.item.key == key } ?: return
            if (!file(key).isFile) return
            entry.item = entry.item.copy(state = Upload.WAITING, error = null, progress = 0f)
            write()
        }
        tell()
        wake()
    }

    /** What the next message of [chat] carries, in the order chosen; null while one is not up, or has failed. */
    @Synchronized
    fun ready(owner: String, chat: String): List<Attached>? {
        val items = items(owner, chat).filterNot { it.voice }
        return if (items.all { it.state == Upload.UP }) items.mapNotNull { it.attached } else null
    }

    /**
     * Gives [owner]'s voice messages that are up to [take], each once, and lets go of them: what [take] gives back is what sends
     * each.
     */
    fun <T> takeVoices(owner: String, take: (String, Attached) -> T): List<T> {
        val taken = synchronized(this) {
            val up = entries.filter { it.owner == owner && it.item.voice && it.item.state == Upload.UP && it.item.attached != null }
            val taken = up.map { take(it.item.chat, it.item.attached!!) }
            entries.removeAll(up)
            for (entry in up) erase(entry.item.key)
            if (up.isNotEmpty()) write()
            taken
        }
        if (taken.isNotEmpty()) tell()
        return taken
    }

    /** These are in a message now. */
    fun sent(attached: List<Attached>) {
        val ids = attached.mapNotNull { it.id }.toSet()
        drop { it.item.attached?.id in ids }
    }

    /** A chat that is not the person's any more. */
    fun forget(chat: String) = drop { it.item.chat == chat }

    /** Only [owner]'s stay. */
    fun belongTo(owner: String) = drop { it.owner != owner }

    /** Signing out: nothing chosen stays on the phone (ACC-41). */
    fun clear() {
        drop { true }
        folder.deleteRecursively()
    }

    /** Has what waits sent up, if anything does and nothing is doing it already. */
    fun wake() {
        synchronized(this) { if (running || entries.none { !it.passing && it.item.state == Upload.WAITING }) return }
        kick()
    }

    /** The job's time is up: what is going up stops, and waits. */
    fun stop() {
        stopped = true
    }

    /** Sends up everything that waits, two at a time. True when some still waits for a connection or a server: try again later. */
    fun upload(): Boolean = synchronized(run) {
        stopped = false
        val deferred = mutableSetOf<String>()
        var later = false
        synchronized(this) { running = true }
        while (true) {
            val batch = synchronized(this) {
                val batch = entries.filter { !it.passing && it.item.state == Upload.WAITING && it.item.key !in deferred }.take(AT_ONCE)
                if (batch.isEmpty() || stopped) running = false
                else for (entry in batch) entry.item = entry.item.copy(state = Upload.SENDING)
                batch
            }
            if (batch.isEmpty() || stopped) break
            tell()
            val again = arrayOfNulls<Boolean>(batch.size)
            batch.mapIndexed { index, entry ->
                val key = entry.item.key
                thread { again[index] = send(key) }
            }.forEach { it.join() }
            for ((index, entry) in batch.withIndex()) {
                val retry = again[index] ?: continue
                deferred.add(entry.item.key)
                later = later || retry
            }
        }
        later || stopped
    }

    /** Sends one. Null when it is settled; otherwise it waits, and whether trying again by itself can help. */
    private fun send(key: String): Boolean? {
        val entry = synchronized(this) { entries.firstOrNull { it.item.key == key } } ?: return null
        // A chat that nothing can be sealed for is said so before a video is made ready for it.
        if (judge(entry.item.chat) == Readable.NO) seals(entry.owner, entry.item.chat)?.let {
            return if (it == "network") settle(key, Answer(0, ""), null) else failed(key, it)
        }
        if (!prepare(key)) return null
        val item = synchronized(this) { entries.firstOrNull { it.item.key == key }?.item } ?: return null
        val chat = item.chat.filter { it.isLetterOrDigit() || it == '-' }
        val path = "/api/conversations/$chat/attachments"
        // Asked again: making a video ready takes long enough for a chat to have become encrypted meanwhile (E2E-38).
        return when (judge(item.chat)) {
            // Not known yet: it waits, as with no connection.
            Readable.UNKNOWN -> settle(key, Answer(0, ""), null)
            Readable.YES -> {
                val name = URLEncoder.encode(item.name, "UTF-8")
                val file = file(key)
                val answer = ask(http.request("$path?name=$name").post(body(key, file.length()) { file.inputStream() }).build())
                val attached = attachedIn(answer)
                // A readable video's still follows it; a chat that takes nothing readable never gets this far.
                if (attached?.kind == "video") attached.id?.let { sendStill(it, key) }
                settle(key, answer, attached)
            }
            Readable.NO -> sendSealed(item, path)
        }
    }

    /** Sends one sealed: the file and then its small version, neither readable to anything on the way (E2E-73). */
    private fun sendSealed(item: TrayItem, path: String): Boolean? {
        val source = file(item.key)
        val head = try { headOf(source) } catch (_: IOException) { return failed(item.key, "invalid_attachment") }
        return if (pictureType(head) != null) sendSealedPicture(item, path) else sendSealedFile(item, path)
    }

    private fun sendSealedPicture(item: TrayItem, path: String): Boolean? {
        val key = item.key
        val bytes = try { file(key).readBytes() } catch (_: IOException) { return failed(key, "invalid_attachment") }
        val made = when (val result = picture(bytes, item.name)) {
            is Prepared.Refused ->
                return if (result.code == "network") settle(key, Answer(0, ""), null) else failed(key, result.code)
            is Prepared.Picture -> result
        }
        val main = sealBlob(made.main)
        val ref = FileRef("", SealedPart(base64(main.key), base64(main.sha), made.main.size), FileKind.Image, made.name,
            w = made.width, h = made.height, anim = made.anim)
        return upload(key, path, ref, main.sealed.size.toLong(), { main.sealed.inputStream() }, made.small)
    }

    /** A video or a file: sealed into a second file, a chunk at a time, so that it is never held whole in memory. */
    private fun sendSealedFile(item: TrayItem, path: String): Boolean? {
        val key = item.key
        val source = file(key)
        val made = when (val result = media(source, item.name, still(key))) {
            is ReadyFile.Refused ->
                return if (result.code == "network") settle(key, Answer(0, ""), null) else failed(key, result.code)
            is ReadyFile.Made -> result
        }
        val box = File(folder, "$key.sealed")
        return try {
            val sealed = sealFile(source, box)
            val ref = FileRef("", SealedPart(base64(sealed.key), base64(sealed.sha), sealed.n), made.kind, made.name, w = made.width,
                h = made.height, ms = made.ms)
            upload(key, path, ref, box.length(), { box.inputStream() }, made.small)
        } catch (_: IOException) {
            failed(key, "invalid_attachment")
        } finally {
            box.delete()
        }
    }

    /** Sends the sealed bytes, then [small] sealed beside them; [ref] is what the message will say, with the upload's id to come. */
    private fun upload(key: String, path: String, ref: FileRef, length: Long, bytes: () -> InputStream, small: ByteArray?): Boolean? {
        val up = ask(http.request("$path?sealed=true&kind=${ref.kind.word}").post(body(key, length, bytes)).build())
        val stored = attachedIn(up) ?: return settle(key, up, null)
        val id = stored.id?.filter { it.isLetterOrDigit() || it == '-' } ?: return settle(key, Answer(0, ""), null)
        var t: SealedPart? = null
        if (small != null) {
            val sealed = sealBlob(small)
            val poster = ask(http.request("/api/attachments/$id/poster").put(sealed.sealed.toRequestBody(OCTETS)).build())
            if (!poster.ok) return settle(key, poster, null)
            t = SealedPart(base64(sealed.key), base64(sealed.sha), small.size)
        }
        val said = ref.copy(id = id, t = t)
        return settle(key, up, Attached(ref.kind.word, ref.name, id, ref.w, ref.h, size = ref.part.n.toLong(),
            durationMs = ref.ms?.toLong(), animated = ref.anim, sealed = said))
    }

    private fun ask(request: Request): Answer {
        val client = http.client.newBuilder().writeTimeout(STILL_SECONDS, TimeUnit.SECONDS).readTimeout(STILL_SECONDS, TimeUnit.SECONDS).build()
        return try {
            http.execute(request, client).use { Answer(it.code, it.body.string()) }
        } catch (_: IOException) {
            Answer(0, "")
        }
    }

    private fun attachedIn(answer: Answer): Attached? =
        if (answer.ok) try { Attached.of(JSONObject(answer.body)) } catch (_: JSONException) { null } else null

    private fun failed(key: String, code: String): Boolean? = settle(key, Answer(400, JSONObject().put("error", code).toString()), null)

    /** Takes the server's answer to one, [attached] being what is now up; gives back what [send] does. */
    private fun settle(key: String, answer: Answer, attached: Attached?): Boolean? {
        // No connection, or a server that is busy or away, is waited out; a sign-in or an app that is over waits for what comes after.
        val away = answer.status == 0 || answer.status == 429 || answer.status >= 500 || (answer.ok && attached == null)
        val over = answer.status == 401 || answer.appTooOld
        synchronized(this) {
            val entry = entries.firstOrNull { it.item.key == key } ?: return null
            entry.item = when {
                attached != null -> entry.item.copy(state = Upload.UP, progress = 1f, attached = attached)
                away || over -> entry.item.copy(state = Upload.WAITING, progress = 0f)
                else -> entry.item.copy(state = Upload.FAILED, progress = 0f, error = answer.error ?: "unknown")
            }
            write()
        }
        tell()
        return if (away) true else if (over) false else null
    }

    /**
     * Makes a video ready, if this one is a video that is not (MED-9): the file in the tray is then what goes up. False when there
     * is nothing to send now.
     */
    private fun prepare(key: String): Boolean {
        synchronized(making) {
            val most = synchronized(this) { entries.firstOrNull { it.item.key == key }?.item }?.videoMost ?: return true
            fun gone() = stopped || synchronized(this) { entries.none { it.item.key == key } }
            note(key) { it.copy(state = Upload.PREPARING, progress = 0f) }
            var ready = if (gone()) Ready.Stopped
                else video?.make(file(key), made(key), still(key), most, { progress(key, it) }, ::gone) ?: Ready.Refused("video_cannot_shrink")
            if (ready == Ready.Made && !made(key).renameTo(file(key))) ready = Ready.Refused("video_cannot_shrink")
            note(key) {
                when (val now = ready) {
                    Ready.Made -> it.copy(state = Upload.SENDING, progress = 0f, name = mp4Name(it.name), videoMost = null)
                    is Ready.Refused -> it.copy(state = Upload.FAILED, progress = 0f, error = now.code)
                    Ready.Stopped -> it.copy(state = Upload.WAITING, progress = 0f)
                }
            }
            if (ready != Ready.Made) {
                made(key).delete()
                // Taken out while it was being made: nothing of it stays.
                if (synchronized(this) { entries.none { it.item.key == key } }) erase(key)
            }
            return ready == Ready.Made
        }
    }

    private fun note(key: String, change: (TrayItem) -> TrayItem) {
        synchronized(this) {
            val entry = entries.firstOrNull { it.item.key == key } ?: return
            entry.item = change(entry.item)
            write()
        }
        tell()
    }

    /** A video's still picture, which only its sender can give, before it is in a message; without one it still plays. */
    private fun sendStill(attachment: String, key: String) {
        val picture = still(key)
        if (!picture.isFile || !attachment.all { it.isLetterOrDigit() || it == '-' }) return
        try {
            http.execute(http.request("/api/attachments/$attachment/poster").put(picture.asRequestBody(JPEG)).build()).close()
        } catch (_: IOException) {
            // The video is up: it is not sent again for its still.
        }
    }

    /** [bytes] are what goes up for [key]: its file, or that file sealed. */
    private fun body(key: String, length: Long, bytes: () -> InputStream): RequestBody = object : RequestBody() {
        override fun contentType(): MediaType = OCTETS
        override fun contentLength(): Long = length
        override fun writeTo(sink: BufferedSink) {
            var written = 0L
            var told = 0f
            bytes().use { input ->
                val buffer = ByteArray(CHUNK)
                while (true) {
                    val read = input.read(buffer)
                    if (read < 0) break
                    // Taken out while it was going up, or the job's time is up.
                    val entry = synchronized(this@Tray) { entries.firstOrNull { it.item.key == key } }
                    // The job's end does not stop what a person is passing on.
                    if (entry == null || (stopped && !entry.passing)) throw IOException("stopped")
                    sink.write(buffer, 0, read)
                    written += read
                    val part = written.toFloat() / length
                    if (part - told >= STEP) {
                        told = part
                        progress(key, part)
                    }
                }
            }
        }
    }

    private fun progress(key: String, part: Float) {
        synchronized(this) { entries.firstOrNull { it.item.key == key }?.let { it.item = it.item.copy(progress = part) } }
        tell()
    }

    private fun put(owner: String, item: TrayItem) {
        synchronized(this) {
            entries.add(Entry(owner, item))
            write()
        }
        tell()
    }

    private fun drop(which: (Entry) -> Boolean) {
        synchronized(this) {
            val gone = entries.filter(which)
            if (gone.isEmpty()) return
            entries.removeAll(gone)
            for (entry in gone) erase(entry.item.key)
            write()
        }
        tell()
    }

    private fun tell() = listeners.forEach { it() }

    private fun write() {
        val all = JSONArray()
        for (entry in entries.filterNot { it.passing }) {
            val item = entry.item
            all.put(JSONObject().put("owner", entry.owner).put("key", item.key).put("chat", item.chat).put("name", item.name)
                .put("state", item.state.name).put("error", item.error).put("attached", item.attached?.json())
                .put("voice", item.voice).put("videoMost", item.videoMost))
        }
        try {
            folder.mkdirs()
            val next = File(folder, "tray.tmp")
            next.writeText(all.toString())
            if (!next.renameTo(index)) next.delete()
        } catch (_: IOException) {
            // A full phone: the tray is as good as the app's memory of it.
        }
    }

    private fun read(): MutableList<Entry> {
        val kept = try {
            JSONArray(index.readText()).items().filterIsInstance<JSONObject>()
        } catch (_: IOException) {
            emptyList()
        } catch (_: JSONException) {
            emptyList()
        }
        return kept.mapNotNull { json ->
            val key = json.text("key") ?: return@mapNotNull null
            val state = Upload.entries.firstOrNull { it.name == json.text("state") } ?: return@mapNotNull null
            Entry(json.text("owner") ?: return@mapNotNull null, TrayItem(key, json.text("chat") ?: return@mapNotNull null,
                json.text("name").orEmpty(),
                // One that was on its way when the app ended goes again.
                if (state == Upload.SENDING || state == Upload.PREPARING) Upload.WAITING else state,
                json.text("error"), if (state == Upload.UP) 1f else 0f, json.optJSONObject("attached")?.let(Attached::of),
                json.opt("voice") == true, json.number("videoMost")))
        }.toMutableList()
    }
}
