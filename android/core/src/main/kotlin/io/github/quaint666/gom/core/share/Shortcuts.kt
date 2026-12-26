package io.github.quaint666.gom.core.share

import android.content.Context
import android.content.Intent
import android.content.pm.ShortcutInfo
import android.content.pm.ShortcutManager
import android.graphics.drawable.Icon
import io.github.quaint666.gom.core.chats.Conversation

/** The extra a shortcut to a chat opens the app with: the chat's id. */
const val SHORTCUT_CHAT = "chat"

/** What makes a shortcut a place in Android's share sheet; the app's `res/xml/shortcuts.xml` names the same. */
private const val SHARE_CATEGORY = "io.github.quaint666.gom.category.CHAT_SHARE"

/** How many recent chats are offered. */
private const val MOST = 4

/** A chat as Android offers it; [share]: in the share sheet too. */
data class ChatShortcut(val id: String, val name: String, val share: Boolean)

/**
 * The chats that may be shortcuts, newest first: never a hidden one or one whose words are hidden (PLT-53), since whoever holds
 * the phone sees the names. One a share cannot go into ([shareable]) is a shortcut but no place in the share sheet.
 */
fun shortcutsOf(chats: List<Conversation>, shareable: List<Conversation>, name: (Conversation) -> String): List<ChatShortcut> {
    val targets = shareable.map { it.id }.toSet()
    return newestFirst(chats.filter { !it.hidden && !it.wordsHidden }).map { ChatShortcut(it.id, name(it), it.id in targets) }
}

/** Android's shortcuts, as the app uses them. */
interface ShortcutPlace {
    /** [all] the chats that may be one; the newest of them are offered, and any other that Android still holds goes. */
    fun show(all: List<ChatShortcut>)
    fun clear()
}

object NoShortcuts : ShortcutPlace {
    override fun show(all: List<ChatShortcut>) {}
    override fun clear() {}
}

/** Blocks: never on the main thread. */
class PhoneShortcuts(private val context: Context) : ShortcutPlace {
    private val service get() = context.getSystemService(ShortcutManager::class.java)
    private var shown: List<ChatShortcut>? = null

    @Synchronized
    override fun show(all: List<ChatShortcut>) {
        val manager = service ?: return
        val eligible = all.map { it.id }.toSet()
        remove(manager, held(manager).filter { it.id !in eligible })
        val wanted = all.take(minOf(MOST, manager.maxShortcutCountPerActivity))
        if (wanted == shown) return
        val app = context.packageManager.getLaunchIntentForPackage(context.packageName)?.component ?: return
        // A pinned one of a chat that was away and is back works again.
        manager.enableShortcuts(wanted.map { it.id })
        val set = manager.setDynamicShortcuts(wanted.mapIndexed { rank, chat ->
            // The flags keep the app's open screen, and what is being written there, instead of starting afresh.
            val open = Intent(Intent.ACTION_VIEW).setComponent(app).putExtra(SHORTCUT_CHAT, chat.id)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            ShortcutInfo.Builder(context, chat.id).setShortLabel(chat.name.ifBlank { "…" }).setIntent(open).setRank(rank)
                .setIcon(Icon.createWithResource(context, context.applicationInfo.icon))
                .setCategories(if (chat.share) setOf(SHARE_CATEGORY) else emptySet()).setLongLived(true).build()
        })
        // Android turns down a change made too often in the background: asked again with the next list.
        shown = if (set) wanted else null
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
