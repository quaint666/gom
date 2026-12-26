package io.github.quaint666.gom.core.share

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import io.github.quaint666.gom.ShareSource
import io.github.quaint666.gom.Shares

private val ID = Regex("^[0-9a-fA-F-]{36}$")

/**
 * What came from outside the app and waits for the signed-in screens: a share (PLT-10), and the chat a shortcut names (PLT-53).
 * One for the process, so that a redrawn screen finds it (PLT-52); the screens look again whenever it changes.
 */
class Sharing(private val shares: Shares) {
    private var changes by mutableIntStateOf(0)

    /** The chat a tapped shortcut names, until it is opened. */
    var wanted by mutableStateOf<String?>(null)
        private set

    /** The chat already chosen in Android's share sheet, until the share is put there. */
    var chosen by mutableStateOf<String?>(null)
        private set

    /** How many files of the newest share could not be taken, until the person has been told. */
    var unread by mutableIntStateOf(0)
        private set

    /** Something to tell in the chat a share was just put into. */
    private var note: String? = null

    /** Whether a share, or word of one that could not be read, waits. */
    val waiting: Boolean
        get() {
            changes
            return unread > 0 || shares.held() != null
        }

    /** Copies what was shared; [chat] is the one chosen in the share sheet. Blocks: never on the main thread. */
    fun take(words: String, sources: List<ShareSource>, chat: String?) {
        val received = shares.receive(words, sources)
        unread = received.leftOut
        chosen = chat?.takeIf { received.kept && ID.matches(it) }
        changes++
    }

    fun open(chat: String) {
        if (ID.matches(chat)) wanted = chat
    }

    fun opened() {
        wanted = null
    }

    /** The choice made in the share sheet has been tried. */
    fun tried() {
        chosen = null
    }

    /** The share is in [said]'s chat now, or given up: nothing more waits from it. */
    fun done(said: String? = null) {
        note = said
        chosen = null
        unread = 0
        changes++
    }

    fun takeNote(): String? = note.also { note = null }

    /** The person put the share away, or signed out: its copies go. */
    fun cancel() {
        shares.drop()
        wanted = null
        done()
    }

    /** The app came to the front: a share past its time goes. */
    fun sweep() {
        shares.sweep()
        changes++
    }
}
