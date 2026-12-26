package io.github.quaint666.gom.core.stickers

import io.github.quaint666.gom.core.Answer
import io.github.quaint666.gom.core.Failure
import io.github.quaint666.gom.core.text
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/** A pack of someone's making (`Chat/StickerPacks.cs`): the person's own, saved by them, or one the owner made everyone's. */
data class Pack(val id: String, val name: String, val standard: Boolean, val mine: Boolean, val saved: Boolean, val hidden: Boolean,
    val maker: String?, val codes: List<String>) {
    companion object {
        fun of(json: JSONObject): Pack? {
            val id = json.text("id") ?: return null
            val stickers = json.optJSONArray("stickers") ?: JSONArray()
            return Pack(id, json.text("name").orEmpty(), json.opt("standard") == true, json.opt("mine") == true,
                json.opt("saved") == true, json.opt("hidden") == true, json.text("maker"),
                (0 until stickers.length()).mapNotNull { stickers.optJSONObject(it)?.text("code") }.filter(::isCustomSticker))
        }
    }
}

/** The pack a sticker belongs to, or why it is not there: null [failure] and null [pack] means it is gone. */
class FoundPack(val pack: Pack?, val failure: Failure?)

/** The requests about sticker packs. [send] is a request on Gom: method, path, body. Blocks: never on the main thread. */
class StickerPacks(private val send: (String, String, String?) -> Answer) {
    /** The packs in the person's panel, in its order; null when they cannot be had now. */
    fun panel(): List<Pack>? {
        val answer = send("GET", "/api/sticker-packs", null)
        if (!answer.ok) return null
        return try {
            val all = JSONArray(answer.body)
            (0 until all.length()).mapNotNull { all.optJSONObject(it)?.let(Pack::of) }.filter { it.codes.isNotEmpty() && !it.hidden }
        } catch (_: JSONException) {
            null
        }
    }

    fun of(code: String): FoundPack {
        val answer = send("GET", "/api/stickers/${id(code)}/pack", null)
        if (answer.status == 404) return FoundPack(null, null)
        if (!answer.ok) return FoundPack(null, Failure.of(answer))
        val pack = try {
            Pack.of(JSONObject(answer.body))
        } catch (_: JSONException) {
            null
        }
        return FoundPack(pack, if (pack == null) Failure("unknown") else null)
    }

    /** Saves [pack] to the panel, found by one of its stickers. Null when done, as the ones below. */
    fun save(pack: String, code: String): Failure? = ask("PUT", "/api/sticker-packs/${safe(pack)}/saved?sticker=${id(code)}")

    fun unsave(pack: String): Failure? = ask("DELETE", "/api/sticker-packs/${safe(pack)}/saved")

    /** Takes a pack that is everyone's out of this person's own panel. */
    fun hide(pack: String): Failure? = ask("PUT", "/api/sticker-packs/${safe(pack)}/hidden")

    private fun ask(method: String, path: String): Failure? {
        val answer = send(method, path, null)
        return if (answer.ok) null else Failure.of(answer)
    }

    /** A custom sticker's id in its code. */
    private fun id(code: String) = safe(code.removePrefix("c-"))

    private fun safe(id: String) = id.filter { it.isLetterOrDigit() || it == '-' }
}
