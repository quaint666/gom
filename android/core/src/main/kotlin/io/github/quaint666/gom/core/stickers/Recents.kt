package io.github.quaint666.gom.core.stickers

import io.github.quaint666.gom.shared.Lists
import java.io.File
import java.io.IOException
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/**
 * The stickers and emoji a person used lately on this phone, newest first (MED-41), and the tab of the panel used last. One
 * person's at a time: another's are not shown, and are written over.
 */
class Recents(private val file: File) {
    private val offered by lazy { Lists.stickerPacks.flatMapTo(HashSet()) { it.items } }
    private val emojis by lazy { Lists.emojiGroups.flatMapTo(HashSet()) { it.items } }

    /** Only what is offered now, and anyone's own making. */
    fun stickers(user: String): List<String> = list(user, STICKERS).filter { it in offered || isCustomSticker(it) }
        .take(Lists.RECENT_STICKERS_MAX)

    fun emoji(user: String): List<String> = list(user, EMOJI).filter { it in emojis }.take(Lists.RECENT_EMOJI_MAX)

    fun usedSticker(user: String, code: String) = used(user, STICKERS, code, Lists.RECENT_STICKERS_MAX)

    fun usedEmoji(user: String, emoji: String) = used(user, EMOJI, emoji, Lists.RECENT_EMOJI_MAX)

    /** Whether the panel was left on its emoji; it opens on the stickers the first time. */
    @Synchronized
    fun onEmoji(user: String): Boolean = read(user).optBoolean(ON_EMOJI)

    @Synchronized
    fun chose(user: String, emoji: Boolean) = write(read(user).put(ON_EMOJI, emoji))

    @Synchronized
    fun forget() {
        file.delete()
    }

    @Synchronized
    private fun list(user: String, name: String): List<String> {
        val array = read(user).optJSONArray(name) ?: return emptyList()
        return (0 until array.length()).mapNotNull { array.opt(it) as? String }
    }

    @Synchronized
    private fun used(user: String, name: String, value: String, most: Int) =
        write(read(user).put(name, JSONArray((listOf(value) + list(user, name).filter { it != value }).take(most))))

    private fun read(user: String): JSONObject {
        val kept = try {
            JSONObject(file.readText())
        } catch (_: IOException) {
            null
        } catch (_: JSONException) {
            null
        }
        return kept?.takeIf { it.opt(OWNER) == user } ?: JSONObject().put(OWNER, user)
    }

    private fun write(all: JSONObject) {
        // Not worth ending the app when it cannot be written: it is just not remembered.
        try {
            file.writeText(all.toString())
        } catch (_: IOException) {
        }
    }

    private companion object {
        const val OWNER = "owner"
        const val STICKERS = "stickers"
        const val EMOJI = "emoji"
        const val ON_EMOJI = "onEmoji"
    }
}
