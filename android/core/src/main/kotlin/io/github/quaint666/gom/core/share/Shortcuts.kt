package io.github.quaint666.gom.core.share

import android.app.Person
import android.content.ComponentName
import android.content.Context
import android.content.LocusId
import android.content.Intent
import android.content.pm.ShortcutInfo
import android.content.pm.ShortcutManager
import android.graphics.Bitmap
import android.os.PersistableBundle
import android.graphics.drawable.Icon
import io.github.quaint666.gom.core.chats.Conversation
import io.github.quaint666.gom.core.chats.find

/** The extra a shortcut to a chat opens the app with: the chat's id. */
const val SHORTCUT_CHAT = "chat"

/** What makes a shortcut a place in Android's share sheet; the app's `res/xml/shortcuts.xml` names the same. */
private const val SHARE_CATEGORY = "io.github.quaint666.gom.category.CHAT_SHARE"

/** How many recent chats are offered. */
private const val MOST = 4

/** The side of an adaptive icon. */
private const val ICON_DP = 108

private const val FACE_NAME = "face"
private const val FACE_PICTURE = "picture"
private const val FACE_FILL = "fill"
private const val FACE_INK = "ink"

/** A chat as Android offers it; [share]: in the share sheet too. */
data class ChatShortcut(val id: String, val name: String, val share: Boolean, val threads: List<String> = emptyList(),
    val face: Face? = null)

/**
 * The chats that may be shortcuts, newest first: never a hidden one or one whose words are hidden (PLT-53), since whoever holds
 * the phone sees the names. One a share cannot go into ([shareable]) is a shortcut but no place in the share sheet.
 */
fun shortcutsOf(chats: List<Conversation>, shareable: List<Conversation>, face: (Conversation) -> Face? = { null },
    name: (Conversation) -> String): List<ChatShortcut> {
    val targets = shareable.map { it.id }.toSet()
    return newestFirst(chats.filter { !it.hidden && !it.wordsHidden }).map { ChatShortcut(it.id, name(it), it.id in targets, it.threads, face(it)) }
}

/** Android's shortcuts, as the app uses them. */
interface ShortcutPlace {
    /** [all] the chats that may be one; the newest of them are offered, and any other that Android still holds goes. */
    fun show(all: List<ChatShortcut>)
    /** [chat] has a shortcut now, however old it is: a bubble hangs on one (NOT-27). Answers the icon it is drawn with. */
    fun ensure(chat: ChatShortcut): Bitmap?
    fun clear()
}

object NoShortcuts : ShortcutPlace {
    override fun show(all: List<ChatShortcut>) {}
    override fun ensure(chat: ChatShortcut): Bitmap? = null
    override fun clear() {}
}

/** [picture] loads a chat's picture. Blocks: never on the main thread. */
class PhoneShortcuts(private val context: Context, private val picture: (String) -> Bitmap? = { null }) : ShortcutPlace {
    private val service get() = context.getSystemService(ShortcutManager::class.java)
    private var shown: List<ChatShortcut>? = null

    @Synchronized
    override fun show(all: List<ChatShortcut>) {
        val manager = service ?: return
        val eligible = eligible(all)
        remove(manager, held(manager).filter { it.id !in eligible })
        val wanted = all.take(minOf(MOST, manager.maxShortcutCountPerActivity))
        if (wanted == shown) return
        val app = app() ?: return
        // A pinned one of a chat that was away and is back works again.
        manager.enableShortcuts(wanted.map { it.id })
        val arts = wanted.map(::art)
        val set = manager.setDynamicShortcuts(wanted.mapIndexed { rank, chat -> shortcut(app, chat, arts[rank]).setRank(rank).build() })
        // Android turns down a change made too often in the background, and a picture may not be had now: asked again with the
        // next list.
        shown = if (set && arts.all { it?.whole != false }) wanted else null
    }

    @Synchronized
    override fun ensure(chat: ChatShortcut): Bitmap? {
        val art = art(chat)
        val manager = service ?: return art?.icon
        val app = app() ?: return art?.icon
        val there = held(manager).firstOrNull { it.id == chat.id && it.isEnabled }
            ?.let { ChatShortcut(it.id, it.shortLabel.toString(), SHARE_CATEGORY in it.categories.orEmpty(), face = faceHeld(it)) }
        val wanted = ensured(there, chat.id, chat.name.ifBlank { "…" }, chat.face) ?: return art?.icon
        manager.pushDynamicShortcut(shortcut(app, wanted, art).build())
        // The next list puts the newest chats back in their places.
        shown = null
        return art?.icon
    }

    /** A drawn face; [whole]: with the picture it should have. */
    private class Art(val icon: Bitmap, val whole: Boolean)

    private fun art(chat: ChatShortcut): Art? {
        val face = chat.face ?: return null
        val loaded = face.picture?.let(picture)
        return Art(drawn(face, loaded, (ICON_DP * context.resources.displayMetrics.density).toInt()), face.picture == null || loaded != null)
    }

    /** What a shortcut was drawn from, so that a change is seen; none when it was drawn short of its picture. */
    private fun faceHeld(shortcut: ShortcutInfo): Face? = shortcut.extras?.let { extras ->
        Face(extras.getString(FACE_NAME) ?: return null, extras.getString(FACE_PICTURE), extras.getInt(FACE_FILL), extras.getInt(FACE_INK))
    }

    private fun app() = context.packageManager.getLaunchIntentForPackage(context.packageName)?.component

    private fun shortcut(app: ComponentName, chat: ChatShortcut, art: Art?): ShortcutInfo.Builder {
        // The flags keep the app's open screen, and what is being written there, instead of starting afresh.
        val open = Intent(Intent.ACTION_VIEW).setComponent(app).putExtra(SHORTCUT_CHAT, chat.id)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        return ShortcutInfo.Builder(context, chat.id).setShortLabel(chat.name.ifBlank { "…" }).setIntent(open)
            .setIcon(art?.let { Icon.createWithAdaptiveBitmap(it.icon) }
                ?: Icon.createWithResource(context, context.applicationInfo.icon))
            .setExtras(PersistableBundle().apply {
                val face = chat.face?.takeIf { art?.whole == true } ?: return@apply
                putString(FACE_NAME, face.name)
                putString(FACE_PICTURE, face.picture)
                putInt(FACE_FILL, face.fill)
                putInt(FACE_INK, face.ink)
            })
            .setCategories(if (chat.share) setOf(SHARE_CATEGORY) else emptySet()).setLongLived(true)
            // What makes it a conversation to Android, and so one that can bubble.
            .setLocusId(LocusId(chat.id)).setPerson(Person.Builder().setName(chat.name.ifBlank { "…" }).setKey(chat.id).build())
    }

    @Synchronized
    override fun clear() {
        val manager = service ?: return
        remove(manager, held(manager))
        manager.removeAllDynamicShortcuts()
        shown = null
    }

    private fun held(manager: ShortcutManager): List<ShortcutInfo> = manager.getShortcuts(
        ShortcutManager.FLAG_MATCH_DYNAMIC or ShortcutManager.FLAG_MATCH_PINNED or ShortcutManager.FLAG_MATCH_CACHED)

    /** Everywhere Android keeps one: the launcher's list, its share sheet's memory, and a pinned one, which can only be switched off. */
    private fun remove(manager: ShortcutManager, gone: List<ShortcutInfo>) {
        if (gone.isEmpty()) return
        manager.removeLongLivedShortcuts(gone.map { it.id })
        val pinned = gone.filter { it.isPinned }.map { it.id }
        if (pinned.isNotEmpty()) manager.disableShortcuts(pinned)
        shown = null
    }
}

/** Whether [chat] may be a bubble: it shows the name and the words to whoever holds the phone (NOT-28). */
fun bubbles(chat: Conversation?): Boolean = chat != null && !chat.hidden && !chat.wordsHidden

/** Whether [id], a chat or a thread, may be a bubble: a thread goes by its group, which alone says what is hidden (NOT-28). */
fun mayBubble(chats: List<Conversation>, id: String): Boolean {
    val row = chats.find(id) ?: return false
    return bubbles(row) && bubbles(chats.firstOrNull { it.id == row.home })
}

/** The chats and threads of [chats] that may have no bubble. */
fun bubbleless(chats: List<Conversation>): Set<String> = chats.filterNot(::bubbles).flatMap { listOf(it.id) + it.threads }.toSet()

/** The ids that may have a shortcut: the chats of [all] and their threads. */
fun eligible(all: List<ChatShortcut>): Set<String> = all.flatMap { listOf(it.id) + it.threads }.toSet()

/**
 * What to publish so that [id] has a shortcut named [name], given the one Android [held]; null to leave it. One that is there
 * keeps its place in the share sheet (PLT-53).
 */
fun ensured(held: ChatShortcut?, id: String, name: String, face: Face? = null): ChatShortcut? = when {
    held == null -> ChatShortcut(id, name, share = false, face = face)
    held.name == name && held.face == face -> null
    else -> held.copy(name = name, face = face)
}
