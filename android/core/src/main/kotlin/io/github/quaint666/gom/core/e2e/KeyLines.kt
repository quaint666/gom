package io.github.quaint666.gom.core.e2e

import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/** What a line of a group's thread says (the web's `groups.ts`). */
enum class LineKind { ADDED, MADE_FOR, CHANGED, RESTARTED, LEFT_OUT }

/**
 * From key number [number] on. [by]: who added or started again. [names]: who was added, who the first keys are for, whose key
 * changed or who was left out. An empty name is someone this phone could not name.
 */
data class KeyLine(val number: Long, val kind: LineKind, val by: String = "", val names: List<String> = emptyList())

/** A group's lines as this phone keeps them, sealed beside its keys, and gone with them (E2E-106). */
internal class LineStore(private val keys: PhoneKeys) {

    fun read(chat: String): List<KeyLine> = try {
        val all = JSONArray(keys.note(name(chat)) ?: "[]")
        (0 until all.length()).map(all::getJSONObject).map { line ->
            val names = line.getJSONArray("names")
            KeyLine(line.getLong("number"), LineKind.valueOf(line.getString("kind")), line.getString("by"),
                (0 until names.length()).map(names::getString))
        }
    } catch (_: JSONException) {
        emptyList()
    } catch (_: IllegalArgumentException) {
        emptyList()
    }

    @Synchronized
    fun add(chat: String, line: KeyLine) {
        val kept = read(chat)
        if (line in kept) return
        val all = JSONArray()
        for (each in kept + line) {
            all.put(JSONObject().put("number", each.number).put("kind", each.kind.name).put("by", each.by)
                .put("names", JSONArray(each.names)))
        }
        keys.saveNote(name(chat), all.toString())
    }

    private fun name(chat: String) = "lines:$chat"
}
