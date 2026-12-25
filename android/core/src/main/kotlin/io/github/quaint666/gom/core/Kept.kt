package io.github.quaint666.gom.core

import java.io.File
import java.io.IOException
import org.json.JSONException
import org.json.JSONObject

/**
 * What the app keeps of the server's answers, so that it knows them before it can ask again: the last `GET /api/client` and the
 * language and colour pair of the account. Nothing secret: the sign-in is [CookieStore]'s.
 */
class Kept(folder: File) {
    private val file = File(folder, "kept.json")

    var client: String?
        get() = get("client")
        set(value) = set("client", value)

    var language: String?
        get() = get("language")
        set(value) = set("language", value)

    var palette: String?
        get() = get("palette")
        set(value) = set("palette", value)

    @Synchronized
    private fun get(name: String): String? = read().opt(name) as? String

    @Synchronized
    private fun set(name: String, value: String?) {
        file.writeText(read().put(name, value).toString())
    }

    private fun read(): JSONObject = try {
        JSONObject(file.readText())
    } catch (_: IOException) {
        JSONObject()
    } catch (_: JSONException) {
        JSONObject()
    }
}
