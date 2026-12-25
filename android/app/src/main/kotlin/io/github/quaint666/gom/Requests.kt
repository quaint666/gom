package io.github.quaint666.gom

import io.github.quaint666.gom.core.Answer

/**
 * A request to Gom made by the app itself (a notification's Reply or "Mark as read", the delivery report), by [GomApp.http]. Blocks:
 * never on the main thread.
 */
object Requests {
    fun get(path: String): Answer = GomApp.http.get(path)

    fun post(path: String, json: String): Answer = GomApp.http.send("POST", path, json)
}
