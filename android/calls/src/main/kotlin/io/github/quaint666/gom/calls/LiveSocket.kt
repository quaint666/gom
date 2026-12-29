package io.github.quaint666.gom.calls

import io.github.quaint666.gom.core.GomHttp
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener

/**
 * The app's own socket, open only during a call (decision 33) or a stay in an audio room: the server's frames for this device (an
 * answer, a mid-call offer, the end). Each time it connects, the call asks the server what it missed meanwhile. What [parse] reads
 * reaches [onFrame] on [scope]'s thread.
 */
class LiveSocket<T : Any>(
    private val http: GomHttp,
    private val scope: CoroutineScope,
    private val parse: (String) -> T?,
    private val onFrame: (T) -> Unit,
    private val onOpen: () -> Unit,
) {
    private val client = HttpCallServer.client(http)
    private var socket: WebSocket? = null
    private var retry: Job? = null
    private var wanted = false

    fun open() {
        if (wanted) return
        wanted = true
        connect()
    }

    fun close() {
        wanted = false
        retry?.cancel()
        socket?.close(1000, null)
        socket = null
    }

    private fun connect() {
        if (!wanted) return
        val request = http.socket() ?: return
        socket = client.newWebSocket(request, object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) { scope.launch { if (webSocket === socket) onOpen() } }
            override fun onMessage(webSocket: WebSocket, text: String) {
                val frame = parse(text) ?: return
                scope.launch { if (webSocket === socket) onFrame(frame) }
            }
            // This app release is too old (PLT-37): trying again would only be refused again.
            override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
                if (code != TOO_OLD_CODE || reason != TOO_OLD_REASON) return
                http.refusedAsTooOld()
                webSocket.close(1000, null)
            }
            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) = lost(webSocket)
            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) = lost(webSocket)
        })
    }

    /** Lost while the call goes on (a network change): tried again soon, as the page's socket is. */
    private fun lost(webSocket: WebSocket) {
        scope.launch {
            if (webSocket !== socket || !wanted) return@launch
            socket = null
            retry = scope.launch { delay(RETRY_MS); connect() }
        }
    }

    private companion object {
        const val RETRY_MS = 2_000L
        const val TOO_OLD_CODE = 4426
        const val TOO_OLD_REASON = "app_update_required"
    }
}
