package io.github.quaint666.gom.core.live

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.os.SystemClock
import io.github.quaint666.gom.core.GomHttp
import java.util.concurrent.Executors
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.TimeUnit
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener

private const val NORMAL_CLOSE = 1000

/** Connections to Gom's `/ws`, with the sign-in and the app's release, over the requests' own client. */
fun GomHttp.dial(): Dial = Dial { events ->
    val request = socket() ?: return@Dial null
    val socket = client.newWebSocket(request, object : WebSocketListener() {
        private var done = false

        override fun onMessage(webSocket: WebSocket, text: String) = events.frame(text)

        override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
            webSocket.close(NORMAL_CLOSE, null)
            end { events.closed(code) }
        }

        override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) = end { events.failed(response?.code) }

        private fun end(tell: () -> Unit) {
            if (done) return
            done = true
            tell()
        }
    })
    object : Wire {
        override fun send(text: String) {
            socket.send(text)
        }

        override fun close() {
            socket.close(NORMAL_CLOSE, null)
        }
    }
}

/** The phone's time, which also passes while it sleeps, and a thread of its own to wait on. */
class PhoneTimers : Timers, AutoCloseable {
    private val thread = Executors.newSingleThreadScheduledExecutor()

    override fun now(): Long = SystemClock.elapsedRealtime()

    override fun later(ms: Long, task: () -> Unit): AutoCloseable {
        val scheduled = try {
            thread.schedule(task, ms, TimeUnit.MILLISECONDS)
        } catch (_: RejectedExecutionException) {
            null
        }
        return AutoCloseable { scheduled?.cancel(false) }
    }

    override fun close() {
        thread.shutdownNow()
    }
}

/** Tells [changed] each time the phone's way to the internet becomes another one; closing it stops that. */
fun watchNetwork(context: Context, changed: () -> Unit): AutoCloseable {
    val manager = context.getSystemService(ConnectivityManager::class.java)
    val callback = object : ConnectivityManager.NetworkCallback() {
        private var last: Network? = manager.activeNetwork

        override fun onAvailable(network: Network) {
            if (network != last) changed()
            last = network
        }

        override fun onLost(network: Network) {
            last = null
        }
    }
    manager.registerDefaultNetworkCallback(callback)
    return AutoCloseable { manager.unregisterNetworkCallback(callback) }
}
