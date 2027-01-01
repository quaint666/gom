package io.github.quaint666.gom.core

/** What each window has on screen, where more than one can show a conversation: what any of them draws stays held. */
class Drawn {
    private val windows = HashMap<Any, Set<String>>()

    /** [window] now draws [ids]; returns all that any window draws. */
    @Synchronized
    fun keep(window: Any, ids: Set<String>): Set<String> {
        windows[window] = ids
        return windows.values.flatten().toSet()
    }

    @Synchronized
    fun release(window: Any): Set<String> {
        windows.remove(window)
        return windows.values.flatten().toSet()
    }
}
