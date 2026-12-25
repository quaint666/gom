package io.github.quaint666.gom

import io.github.quaint666.gom.core.SESSION_COOKIE
import java.net.URI
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.DateTimeParseException
import java.time.format.FormatStyle
import java.util.Locale
import org.json.JSONException
import org.json.JSONObject

/**
 * Which addresses the app shows inside, and which go to the browser. Gom's own origin (https only) always stays in; [alsoAllow]
 * is one more host whose pages may load in the web view too (a sign-in in front of a test server), never given the bridge.
 */
class Origins(baseUrl: String, alsoAllow: String = "") {
    private val base: URI? = runCatching { URI(baseUrl.trim()) }.getOrNull()?.takeIf { it.scheme == "https" && !it.host.isNullOrEmpty() }
    private val extra = alsoAllow.trim().lowercase()

    /** Whether the build was given a server at all. */
    val configured: Boolean get() = base != null

    /** "https://host" or "https://host:port": what the bridge answers, and where the app starts. */
    val origin: String get() = base?.let { "https://${it.host.lowercase()}${if (it.port == -1) "" else ":${it.port}"}" } ?: ""

    fun isGom(url: String): Boolean {
        val b = base ?: return false
        val u = parse(url) ?: return false
        return u.scheme == "https" && u.host.equals(b.host, ignoreCase = true) && u.port == b.port
    }

    /**
     * Whether a message from a page reaches the app: only Gom's own origin, and only its top frame. Never a page of [alsoAllow]'s
     * host, which loads inside all the same.
     */
    fun mayUseBridge(sourceOrigin: String, mainFrame: Boolean): Boolean = configured && mainFrame && sourceOrigin.trimEnd('/') == origin

    /**
     * Whether a page may have the microphone (a voice message): only Gom's own pages, and only the microphone; never a page of
     * [alsoAllow]'s host. Android's own question still comes first.
     */
    fun mayUseMicrophone(origin: String, resources: List<String>): Boolean =
        isGom(origin) && resources == listOf(android.webkit.PermissionRequest.RESOURCE_AUDIO_CAPTURE)

    /**
     * Whether a page may have the camera (scanning a device's linking code): only Gom's own pages, and only video, never with the
     * microphone in one request. Android's own question still comes first.
     */
    fun mayUseCamera(origin: String, resources: List<String>): Boolean =
        isGom(origin) && resources == listOf(android.webkit.PermissionRequest.RESOURCE_VIDEO_CAPTURE)

    /** The token in a shared file's address (`/app-share/<token>` on Gom's own origin, which only the app answers); null for any other address. */
    fun shareToken(url: String): String? {
        if (!isGom(url)) return null
        return tokenPattern.matchEntire(parse(url)?.rawPath.orEmpty())?.groupValues?.get(1)
    }

    fun loadsInside(url: String): Boolean {
        if (isGom(url)) return true
        if (extra.isEmpty()) return false
        val u = parse(url) ?: return false
        return u.scheme == "https" && u.host.equals(extra, ignoreCase = true)
    }

    companion object {
        /** Where the page reads what another app shared (`SHARE_PATH` in `Scripts/app.ts`). */
        const val SHARE_PATH = "/app-share/"
    }

    /** A path on Gom ("/c/…" from a notification) as a full address; anything else is the start page. */
    fun page(path: String?): String = if (path != null && path.startsWith("/") && !path.startsWith("//")) origin + path else "$origin/"

    private val tokenPattern = Regex("^" + Regex.escape(SHARE_PATH) + "([0-9a-fA-F-]{36})$")

    private fun parse(url: String): URI? = runCatching { URI(url) }.getOrNull()?.takeIf { !it.host.isNullOrEmpty() }
}

/**
 * Whether another app's shared address may be read: only through another app's content provider. A "file:" address, or one of
 * Gom's own providers, would be read with Gom's own rights and could point at its private files (Android's "confused deputy").
 * [app] is Gom's package; an authority may name a user before an "@".
 */
fun mayShare(scheme: String?, authority: String?, app: String): Boolean {
    val provider = authority?.substringAfterLast('@').orEmpty()
    return scheme == "content" && provider.isNotEmpty() && provider != app && !provider.startsWith("$app.")
}

/** What the page says to the app (protocol 1, `Scripts/app.ts`). */
sealed interface FromPage {
    /** [images]: the largest picture the server takes, in bytes; 0 (an older page) takes no keyboard pictures. */
    data class Hello(val version: Int, val images: Long = 0) : FromPage
    data object Enable : FromPage
    data object Disable : FromPage
    /** The chat page is drawn and can take a share, and it has read the share (or the person dismissed it). Added after protocol 1. */
    data object ShareReady : FromPage
    data object ShareDone : FromPage
    data class Clear(val conversation: String, val read: Boolean = false) : FromPage
    /** The conversation the open page shows and the person is looking at, or none (the list, another page, the window behind): no notification for that one. */
    data class Viewing(val conversation: String?) : FromPage
    data class Theme(val bar: Int?, val page: Int?) : FromPage
    /** Call the friend of this chat (sent only once the app's hello said it takes calls). */
    data class Call(val conversation: String, val name: String, val avatar: String?, val video: Boolean = false) : FromPage

    companion object {
        /** Null for anything the protocol does not know: it is ignored, never guessed at. */
        fun parse(message: String): FromPage? {
            val m = try { JSONObject(message) } catch (_: JSONException) { return null }
            return when (m.optString("t")) {
                "hello" -> Hello(m.optInt("v", 0), m.optLong("images", 0).coerceAtLeast(0))
                "enable" -> Enable
                "disable" -> Disable
                "share-ready" -> ShareReady
                "share-done" -> ShareDone
                "clear" -> m.optString("c").takeIf { it.isNotEmpty() }?.let { Clear(it, m.optBoolean("read")) }
                "viewing" -> Viewing(m.optString("c").takeIf { Push.isId(it) })
                "theme" -> Theme(Colors.parse(m.optString("bar")), Colors.parse(m.optString("page")))
                "call" -> m.optString("c").takeIf { io.github.quaint666.gom.calls.CallProtocol.isId(it) }?.let { c ->
                    Call(c, m.optString("name"), m.optString("avatar").takeIf { it.startsWith("/") && !it.startsWith("//") }, m.optBoolean("video"))
                }
                else -> null
            }
        }
    }
}

/** What the app says to the page (protocol 1). */
object ToPage {
    const val PROTOCOL = 1

    /** [calls]: this build makes and takes calls, so the page offers them (added after protocol 1, as `image` was). */
    fun hello(app: String, push: Boolean, permission: String, fid: String?, calls: Boolean = false): String = JSONObject()
        .put("t", "hello").put("v", PROTOCOL).put("app", app).put("push", push).put("permission", permission)
        // This build gives Gom's pages the camera, to scan a linking code (added after protocol 1).
        .put("scan", true)
        .apply { if (!fid.isNullOrEmpty()) put("fid", fid) }.apply { if (calls) put("calls", true).put("video", true).put("screen", true) }.toString()

    fun enabled(fid: String): String = JSONObject().put("t", "enabled").put("fid", fid).toString()
    fun fid(fid: String): String = JSONObject().put("t", "fid").put("fid", fid).toString()

    /** A picture the keyboard gave, for the page to take as a paste: only the kinds a message takes. */
    fun image(type: String, bytes: ByteArray): String? = if (type !in KEYBOARD_TYPES) null
        else JSONObject().put("t", "image").put("type", type).put("data", java.util.Base64.getEncoder().encodeToString(bytes)).toString()

    /** What the app tells keyboards it takes (Gboard's GIF button shows only when one of these is offered). */
    val KEYBOARD_TYPES = arrayOf("image/gif", "image/webp", "image/png", "image/jpeg")
    val denied: String = """{"t":"denied"}"""
    val failed: String = """{"t":"failed"}"""
}

/** The page's CSS colours, as the app needs them for the system bars. */
object Colors {
    private val hex = Regex("^#([0-9a-fA-F]{6})$")
    private val rgb = Regex("""^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*(?:,\s*[\d.]+\s*)?\)$""")

    /** An opaque ARGB colour from "#rrggbb" or "rgb(r, g, b)"; null for anything else. */
    fun parse(css: String): Int? {
        hex.find(css.trim())?.let { return (0xFF shl 24) or it.groupValues[1].toInt(16) }
        rgb.find(css.trim())?.let { m ->
            val (r, g, b) = m.destructured.toList().map { it.toInt() }
            if (r > 255 || g > 255 || b > 255) return null
            return (0xFF shl 24) or (r shl 16) or (g shl 8) or b
        }
        return null
    }

    /** Whether dark icons read better on this colour (its relative brightness, as WCAG weighs it, is over half). */
    fun isLight(color: Int): Boolean {
        fun channel(c: Int): Double = (c / 255.0).let { if (it <= 0.03928) it / 12.92 else Math.pow((it + 0.055) / 1.055, 2.4) }
        val l = 0.2126 * channel((color shr 16) and 0xFF) + 0.7152 * channel((color shr 8) and 0xFF) + 0.0722 * channel(color and 0xFF)
        return l > 0.5
    }
}

/**
 * A notification's words, as the server gives them (`GET /api/push/notice`). For a message there are also its [sender] and [text] (not at the
 * level that names nobody) and its [seq], how far "mark as read" goes. [expiresIn]: the seconds a disappearing message has left.
 */
data class Notice(val title: String, val body: String, val url: String, val tag: String, val sender: String? = null, val text: String? = null, val seq: Long? = null, val expiresIn: Long? = null,
    /** The chat is encrypted: the app cannot encrypt a reply, so the notification offers none. */
    val noReply: Boolean = false) {
    companion object {
        fun parse(json: String): Notice? = try {
            val o = JSONObject(json)
            fun text(key: String): String? = if (o.isNull(key)) null else o.getString(key).takeIf { it.isNotEmpty() }
            Notice(o.getString("title"), o.getString("body"), o.getString("url"), o.getString("tag"), text("sender"), text("text"), if (o.isNull("seq")) null else o.getLong("seq"),
                if (o.isNull("expiresIn")) null else o.getLong("expiresIn"), o.optBoolean("noReply"))
                .takeIf { it.title.isNotEmpty() && it.body.isNotEmpty() && it.url.startsWith("/") && it.tag.isNotEmpty() }
        } catch (_: JSONException) { null }
    }
}

/** What FCM brought (data only, from the server's `PushSender` and `CallPusher`), and where its words are asked for. */
sealed interface Push {
    /** [keep]: a mention added later, whose notification stays when the chat is only read elsewhere. */
    data class Message(val conversation: String, val message: String, val keep: Boolean = false) : Push
    data class Recall(val conversation: String, val message: String) : Push
    /** The chat was read up to [seq] on another device: its notification closes, without a word. */
    data class Read(val conversation: String, val seq: Long) : Push
    data class Owner(val kind: String) : Push
    /** Someone asked to be friends (`request`), or accepted what this person sent (`accepted`). */
    data class Friend(val kind: String) : Push
    /**
     * Something about the person's own account: [kind], the notice's id and when. Only a new sign-in is asked for (it names the
     * device); the others may have signed this phone out, so the app words them itself.
     */
    data class Account(val kind: String, val notice: String, val at: String) : Push

    /** The address that words it. */
    val noticePath: String
        get() = when (this) {
            is Message -> "/api/push/notice?c=$conversation&m=$message"
            is Recall -> "/api/push/notice?c=$conversation&m=$message"
            is Read -> ""   // nothing to word
            is Owner -> "/api/push/notice?owner=$kind"
            is Friend -> "/api/push/notice?friend=$kind"
            is Account -> if (kind == "sign_in") "/api/push/notice?account=$notice" else ""
        }

    companion object {
        private val id = Regex("^[0-9a-fA-F-]{36}$")
        private val accountKinds = setOf("sign_in", "password_changed", "password_reset", "two_step_on", "two_step_off", "reset_link",
            "encryption_device", "keys_replaced", "recovery_key_changed")

        /** Whether this is a conversation or message id (they go into addresses, so they are checked). */
        fun isId(value: String): Boolean = id.matches(value)

        /** Null for calls ([io.github.quaint666.gom.calls.CallPush]) and anything unknown or malformed. Ids are checked, since they go into an address. */
        fun parse(data: Map<String, String>): Push? {
            val c = data["c"]?.takeIf { id.matches(it) }
            val m = data["m"]?.takeIf { id.matches(it) }
            return when (data["t"]) {
                "message" -> if (c != null && m != null) Message(c, m, data["keep"] == "1") else null
                "recall" -> if (c != null && m != null) Recall(c, m) else null
                "read" -> data["s"]?.toLongOrNull()?.let { s -> c?.let { Read(it, s) } }
                "owner" -> data["kind"]?.takeIf { it == "join" || it == "contact" }?.let { Owner(it) }
                "friend" -> data["kind"]?.takeIf { it == "request" || it == "accepted" }?.let { Friend(it) }
                "account" -> {
                    val kind = data["kind"]?.takeIf { it in accountKinds }
                    val notice = data["n"]?.takeIf { id.matches(it) }
                    if (kind != null && notice != null) Account(kind, notice, data["at"].orEmpty()) else null
                }
                else -> null
            }
        }
    }
}

/** The sentence with its time in this phone's own zone, as the page writes it; a time that cannot be read is left off. */
fun timed(words: String, at: String, zone: ZoneId, locale: Locale): String = try {
    val time = DateTimeFormatter.ofLocalizedDateTime(FormatStyle.MEDIUM, FormatStyle.SHORT).withLocale(locale)
    "$words, ${OffsetDateTime.parse(at).atZoneSameInstant(zone).format(time)}"
} catch (_: DateTimeParseException) { words }

/** All of [input] when it is at most [limit] bytes; null when it is longer (read only one byte past the limit to know). */
fun readAtMost(input: java.io.InputStream, limit: Long): ByteArray? {
    val out = java.io.ByteArrayOutputStream()
    val buffer = ByteArray(64 * 1024)
    var total = 0L
    while (true) {
        val n = input.read(buffer)
        if (n < 0) return out.toByteArray()
        total += n
        if (total > limit) return null
        out.write(buffer, 0, n)
    }
}

/**
 * The name a download is saved under, from the server's `Content-Disposition`: `filename*` (UTF-8), else `filename`, else the end of
 * [url]. Android 12 to 14 read neither shape the server sends (`URLUtil.guessFileName`). Never a path: only the last part is kept.
 */
fun downloadName(disposition: String?, url: String): String {
    fun value(pattern: String): String? = disposition?.let { Regex(pattern, RegexOption.IGNORE_CASE).find(it) }?.groupValues?.get(1)
    // A "+" is a plus here, not a space as in a form.
    val encoded = value("""(?:^|;)\s*filename\*\s*=\s*UTF-8''([^;\s]+)""")
        ?.let { runCatching { java.net.URLDecoder.decode(it.replace("+", "%2B"), "UTF-8") }.getOrNull() }
    val quoted = value("""(?:^|;)\s*filename\s*=\s*"((?:\\.|[^"\\])*)"""")?.replace(Regex("""\\(.)"""), "$1")
    val plain = value("""(?:^|;)\s*filename\s*=\s*([^";\s]+)""")
    val last = url.substringBefore('?').substringBefore('#').trimEnd('/').substringAfterLast('/')
    return listOfNotNull(encoded, quoted, plain, last).firstNotNullOfOrNull(::fileName) ?: "file"
}

/** [name] without any folder and without what a file system refuses; null when nothing is left. */
private fun fileName(name: String): String? = name.substringAfterLast('/').substringAfterLast('\\')
    .replace(Regex("""[\x00-\x1f\x7f:*?"<>|]"""), "_").trim().trimStart('.').takeIf { it.isNotEmpty() }

/** The kind a download is saved as: the one its name's ending means ([ofExtension], Android's own table), else the one the server sent. */
fun downloadType(name: String, sent: String?, ofExtension: (String) -> String?): String? =
    name.substringAfterLast('.', "").lowercase().takeIf { it.isNotEmpty() }?.let(ofExtension) ?: sent

/** Gom's session cookie (`SessionCookie.cs`) out of the web view's cookies for Gom; null when signed out. */
fun sessionOf(cookies: String?): String? = cookies?.split(';')?.map { it.trim() }
    ?.firstOrNull { it.startsWith("$SESSION_COOKIE=") }?.substringAfter('=')?.takeIf { it.isNotEmpty() }

/**
 * A notification's [lines] with the one of [message] replaced, or null when it shows no line of it. [ids] names the message of each
 * of the last lines (empty for a line that is none, as a reply typed there), so it may be shorter than [lines].
 */
fun <T> withReplaced(lines: List<T>, ids: List<String>, message: String, replace: (T) -> T): List<T>? {
    val found = ids.lastIndexOf(message)
    val at = found + lines.size - ids.size
    if (found < 0 || at < 0) return null
    return lines.mapIndexed { i, line -> if (i == at) replace(line) else line }
}

/** The ids of a notification's lines after one more: in step with the [lines] kept from before, then [added]. */
fun lineIds(before: List<String>, lines: Int, added: String): List<String> =
    List(maxOf(0, lines - before.size)) { "" } + before.takeLast(lines) + added

/**
 * Whether an intent that reaches Gom while it is open loads a page: a share, or one that names an address. The launcher icon's names
 * neither, and loading then would leave the open chat, with its picked photos, for the list.
 */
fun loadsAgain(share: Boolean, address: String?): Boolean = share || address != null

/**
 * A reply from a notification that did not go out: the typed words stay in it, marked with [note], as there is no queue to send them
 * later. Where the notification cannot take a line, it is put back as it was.
 */
fun afterFailedReply(words: String, note: String, addLine: (String) -> Boolean, restore: () -> Unit) {
    if (!addLine("$words ($note)")) restore()
}
