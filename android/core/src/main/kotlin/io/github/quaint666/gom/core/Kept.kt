package io.github.quaint666.gom.core

import java.io.File
import java.io.IOException
import org.json.JSONException
import org.json.JSONObject

/**
 * What the app keeps of the server's answers, so that it knows them before it can ask again: the last `GET /api/client` and the
 * language, colour pair and background of the account; and how this device draws them (SET-5). Nothing secret: the sign-in is
 * [CookieStore]'s.
 */
class Kept(val folder: File) {
    private val file = File(folder, "kept.json")

    var client: String?
        get() = get("client")
        set(value) = set("client", value)

    /** Nothing of the web-view app's sign-in is left to take over ([CarryOver]). */
    var carried: Boolean
        get() = get("carried") == "1"
        set(value) = set("carried", if (value) "1" else null)

    /** The most the kept files may take on this phone, as chosen (MED-46); null: not chosen. */
    var mediaMost: Long?
        get() = get("mediaMost")?.toLongOrNull()
        set(value) = set("mediaMost", value?.toString())

    var language: String?
        get() = get("language")
        set(value) = set("language", value)

    var palette: String?
        get() = get("palette")
        set(value) = set("palette", value)

    var pattern: String?
        get() = get("pattern")
        set(value) = set("pattern", value)

    /** "light" or "dark"; anything else follows Android. */
    var scheme: String?
        get() = get("scheme")
        set(value) = set("scheme", value)

    var black: Boolean
        get() = get("black") == "1"
        set(value) = set("black", if (value) "1" else null)

    /** How deep dark is, in percent; null: the pair's own. */
    var lift: Int?
        get() = get("lift")?.toIntOrNull()
        set(value) = set("lift", value?.toString())

    /** The chat list's offer of notifications has been put away on this device (NOT-1). */
    var pushLater: Boolean
        get() = get("pushLater") == "1"
        set(value) = set("pushLater", if (value) "1" else null)
    /** Who has put the question about their recovery key off (E2E-23), so that it is not asked again. */
    var keysPutOff: String?
        get() = get("keysPutOff")
        set(value) = set("keysPutOff", value)

    /** Whether [chat] has been seen to be encrypted: nothing readable is written into it again (E2E-38). */
    fun isSealed(chat: String): Boolean = get("sealed:$chat") != null

    fun keepSealed(chat: String) = set("sealed:$chat", "1")

    @Synchronized
    private fun get(name: String): String? = read().opt(name) as? String

    @Synchronized
    private fun set(name: String, value: String?) {
        // A copy of what the server holds, or a choice of looks: not worth ending the app when it cannot be written.
        try {
            file.writeText(read().put(name, value).toString())
        } catch (_: IOException) {
        }
    }

    private fun read(): JSONObject = try {
        JSONObject(file.readText())
    } catch (_: IOException) {
        JSONObject()
    } catch (_: JSONException) {
        JSONObject()
    }
}
