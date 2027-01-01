package io.github.quaint666.gom.core.notify

/**
 * Which chat is on screen, where more than one window can show one (the app and a bubble): the last look still held. A window that
 * leaves takes back only its own, as it may say so after another has already looked.
 */
class Watching(private val say: (String?) -> Unit) {
    private val looks = LinkedHashMap<Any, String>()

    @Synchronized
    fun look(window: Any, chat: String?) {
        looks.remove(window)
        if (chat != null) looks[window] = chat
        say(looks.values.lastOrNull())
    }

    fun away(window: Any) = look(window, null)
}
