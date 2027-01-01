package io.github.quaint666.gom.core.notify

/**
 * What the screens need of the phone's notifications. The app around them gives it (`NativeNotices` in `native/`): the core knows
 * nothing of Firebase.
 */
interface PhoneNotices {
    /** Whether this build was made with what push needs. */
    val available: Boolean
    /** Whether the phone has the service that brings a push. */
    val service: Boolean

    /** Whether Android lets the app notify. */
    fun allowed(): Boolean

    /** Whether Android's question may still be put. */
    fun canAsk(): Boolean

    /** Android's question was put. */
    fun asked()

    /** Whether one of the app's kinds of notification is turned off in Android. */
    fun channelOff(): Boolean

    fun openSettings()

    /** Whether the phone's own switch for bubbles is off (NOT-30). */
    fun bubblesOff(): Boolean

    /** Android's settings for bubbles. */
    fun openBubbleSettings()

    /** This phone's push address, once registered. */
    fun id(): String?

    /** Asks for an address; [done] gets null when there is none to have. It may never be called. */
    fun register(done: (String?) -> Unit)

    fun unregister()

    /** How much this phone's notifications say, as the server was last told or last said. */
    fun level(level: String)

    /** The conversation on screen, or none: its messages are not announced, and its notification closes. */
    fun viewing(chat: String?)

    /** The app is connected, and [list] is the conversations as just answered: closes what was read elsewhere. Blocks. */
    fun connected(list: String)

    /** [chats] may have no bubble: any they have goes, and with it the names Android holds for them (NOT-28). */
    fun shut(chats: Set<String>)

    /** Nothing of the person's stays (ACC-41). */
    fun wipe()
}

/** A phone with no notifications: until the app gives its own. */
object NoNotices : PhoneNotices {
    override val available = false
    override val service = false
    override fun allowed() = false
    override fun canAsk() = false
    override fun asked() = Unit
    override fun channelOff() = false
    override fun openSettings() = Unit
    override fun bubblesOff() = false
    override fun openBubbleSettings() = Unit
    override fun id(): String? = null
    override fun register(done: (String?) -> Unit) = done(null)
    override fun unregister() = Unit
    override fun level(level: String) = Unit
    override fun viewing(chat: String?) = Unit
    override fun connected(list: String) = Unit
    override fun shut(chats: Set<String>) = Unit
    override fun wipe() = Unit
}
