package io.github.quaint666.gom.core

import java.io.File
import java.net.InetAddress
import java.util.concurrent.TimeUnit
import javax.crypto.KeyGenerator
import mockwebserver3.Dispatcher
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import mockwebserver3.RecordedRequest
import okhttp3.OkHttpClient
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okhttp3.tls.HandshakeCertificates
import okhttp3.tls.HeldCertificate

/** A software key in place of Android Keystore's (PhoneTest, on the emulator, uses that one). */
fun testSeal(): Seal {
    val key = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()
    return AesGcmSeal { key }
}

/** A Gom server on this machine (or phone), over https, that answers what a test queues, or what it routes. */
class Server : AutoCloseable {
    private val name = InetAddress.getByName("localhost").canonicalHostName
    private val certificate = HeldCertificate.Builder().addSubjectAlternativeName(name).build()
    private val trusted = HandshakeCertificates.Builder().addTrustedCertificate(certificate.certificate).build()
    private val server = MockWebServer().apply {
        useHttps(HandshakeCertificates.Builder().heldCertificate(certificate).build().sslSocketFactory())
        start()
    }

    /** Routed answers, for a screen whose requests come in no fixed order. */
    private val routes = mutableMapOf<String, ArrayDeque<MockResponse>>()
    /** What arrived, in order, as "METHOD /path" and the body; only once [route] has been used. */
    val arrived = java.util.concurrent.CopyOnWriteArrayList<Pair<String, String>>()

    /** The next answer to "METHOD /path"; the last one set stays for every request after it. Anything not routed is a 404. */
    fun route(request: String, status: Int, body: String = "", vararg headers: Pair<String, String>) {
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                val name = "${request.method} ${request.url.encodedPath}"
                arrived += name to request.body?.utf8().orEmpty()
                heard += request
                val queue = routes[name] ?: return MockResponse.Builder().code(404).build()
                return synchronized(queue) { if (queue.size > 1) queue.removeFirst() else queue.first() }
            }
        }
        val response = MockResponse.Builder().code(status).body(body)
        for ((header, value) in headers) response.addHeader(header, value)
        routes.getOrPut(request) { ArrayDeque() }.add(response.build())
    }

    /** Answers "GET /ws" with a socket, told of to [listener]; after [route] has been used. */
    fun socket(listener: WebSocketListener) {
        routes.getOrPut("GET /ws") { ArrayDeque() }.add(MockResponse.Builder().webSocketUpgrade(kept(listener)).build())
    }

    /** The server's end of each socket taken, to be dropped before the server closes: it cannot while one is open. */
    private val sockets = java.util.concurrent.CopyOnWriteArrayList<WebSocket>()

    private fun kept(listener: WebSocketListener) = object : WebSocketListener() {
        override fun onOpen(webSocket: WebSocket, response: Response) {
            sockets += webSocket
            listener.onOpen(webSocket, response)
        }

        override fun onMessage(webSocket: WebSocket, text: String) = listener.onMessage(webSocket, text)

        override fun onClosing(webSocket: WebSocket, code: Int, reason: String) = listener.onClosing(webSocket, code, reason)

        override fun onClosed(webSocket: WebSocket, code: Int, reason: String) = listener.onClosed(webSocket, code, reason)

        override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) = listener.onFailure(webSocket, t, response)
    }

    private fun drop() = sockets.forEach(WebSocket::cancel)

    /** Forgets what was routed to [request], so that the next [route] of it starts again. */
    fun forget(request: String) {
        routes.remove(request)
    }

    private val heard = java.util.concurrent.CopyOnWriteArrayList<RecordedRequest>()

    /** The whole address and the [header] of each request sent as "METHOD /path". */
    fun addresses(request: String, header: String): List<Pair<String, String?>> =
        heard.filter { "${it.method} ${it.url.encodedPath}" == request }.map { it.url.toString() to it.headers[header] }

    /** The bodies sent as "METHOD /path". */
    fun sent(request: String): List<String> = arrived.filter { it.first == request }.map { it.second }

    val origin: String = "https://$name:${server.port}"
    val client: OkHttpClient = OkHttpClient.Builder().sslSocketFactory(trusted.sslSocketFactory(), trusted.trustManager).build()
    val requests: Int get() = server.requestCount

    fun answer(status: Int, body: String = "", vararg headers: Pair<String, String>) {
        val response = MockResponse.Builder().code(status).body(body)
        for ((header, value) in headers) response.addHeader(header, value)
        server.enqueue(response.build())
    }

    /** The next request sent; fails, rather than waits, when there is none. */
    fun request() = checkNotNull(server.takeRequest(5, TimeUnit.SECONDS)) { "no request reached the server" }

    fun stop() {
        drop()
        server.close()
    }

    override fun close() = stop()

    fun cookies(folder: File, seal: Seal = testSeal()) = CookieStore(File(folder, "session.sealed"), seal)

    fun kept(folder: File) = Kept(folder)

    fun http(cookies: CookieStore) = GomHttp(origin, "4.0.0", "16", cookies, client)
}
