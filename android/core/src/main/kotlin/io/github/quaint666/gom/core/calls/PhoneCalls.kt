package io.github.quaint666.gom.core.calls

import io.github.quaint666.gom.core.chats.Conversation
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flowOf

/** A call going on while its own screen is away: who with, since when once connected, and whether your microphone is off. */
data class ShrunkCall(val name: String, val connectedAt: Long?, val muted: Boolean)

/**
 * What the screens need of the phone's calls. The app around them gives it (`NativeCalls` in `native/`): the core knows nothing
 * of WebRTC or of Android's call system.
 */
interface PhoneCalls {
    /** Whether this build takes calls; without it nothing offers one (CAL-39). */
    val available: Boolean

    /** The call to show a bar for; null when none goes on. A call that still rings here is not one. */
    val shrunk: Flow<ShrunkCall?>

    /** Calls the friend of this one-to-one chat: the microphone is asked for first, and the call's screen comes up. */
    fun call(conversation: String, name: String, avatar: String?, video: Boolean)

    /** Back to the call's screen. */
    fun back()

    /** The person's sign-in ended: so does the call (ACC-41). */
    fun end()
}

/** A phone with no calls: until the app gives its own. */
object NoCalls : PhoneCalls {
    override val available = false
    override val shrunk: Flow<ShrunkCall?> = flowOf(null)
    override fun call(conversation: String, name: String, avatar: String?, video: Boolean) = Unit
    override fun back() = Unit
    override fun end() = Unit
}

/** Whether [chat] can be called: only a one-to-one chat with a friend (their ID is there only then), in a build with calls (CAL-39). */
fun PhoneCalls.offers(chat: Conversation): Boolean = available && chat.kind == "direct" && chat.peerId != null && chat.peerGomId != null

/** Calls the friend of [chat], as far as it can be called. */
fun PhoneCalls.call(chat: Conversation, video: Boolean = false) {
    if (offers(chat)) call(chat.id, chat.title ?: chat.peerName.orEmpty(), chat.avatar, video)
}
