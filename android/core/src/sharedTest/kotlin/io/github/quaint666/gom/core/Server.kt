package io.github.quaint666.gom.core

import okio.Buffer
import java.io.File
import java.net.InetAddress
import java.util.concurrent.TimeUnit
import javax.crypto.KeyGenerator
import mockwebserver3.Dispatcher
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import mockwebserver3.RecordedRequest
import okhttp3.OkHttpClient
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

    private val arrivals = java.util.concurrent.ConcurrentHashMap<String, () -> Unit>()

    /**
     * Runs [act] once, as "METHOD /path" arrives and before it is answered: what the server holds differently from that request on.
     * The app asks again in its own time (a socket that connects late), so a test cannot change an answer before the request.
     */
    fun onArrival(request: String, act: () -> Unit) {
        arrivals[request] = act
    }

    /** The next answer to "METHOD /path"; the last one set stays for every request after it. Anything not routed is a 404. */
    fun route(request: String, status: Int, body: String = "", vararg headers: Pair<String, String>) {
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                val name = "${request.method} ${request.url.encodedPath}"
                arrived += name to request.body?.utf8().orEmpty()
                heard += request
                arrivals.remove(name)?.invoke()
                val queue = routes[name] ?: return MockResponse.Builder().code(404).build()
                return synchronized(queue) { if (queue.size > 1) queue.removeFirst() else queue.first() }
            }
        }
        val response = MockResponse.Builder().code(status).body(body)
        for ((header, value) in headers) response.addHeader(header, value)
        routes.getOrPut(request) { ArrayDeque() }.add(response.build())
    }

    /** [route] for an answer that is not words; after [route] has been used. */
    fun routeBytes(request: String, body: ByteArray) {
        routes.getOrPut(request) { ArrayDeque() }.add(MockResponse.Builder().code(200).body(Buffer().write(body)).build())
    }

    /** Answers "GET /ws" with a socket, told of to [listener]; after [route] has been used. */
    fun socket(listener: WebSocketListener) {
        routes.getOrPut("GET /ws") { ArrayDeque() }.add(MockResponse.Builder().webSocketUpgrade(listener).build())
    }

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

    /**
     * Stops the server. It gives up, with an [AssertionError], when a socket the app still holds does not end in time, which
     * says nothing about the app: that alone is let go.
     */
    fun stop() {
        try {
            server.close()
        } catch (e: AssertionError) {
            if (e.message?.contains("shut down") != true) throw e
        }
    }

    override fun close() = stop()

    fun cookies(folder: File, seal: Seal = testSeal()) = CookieStore(File(folder, "session.sealed"), seal)

    fun kept(folder: File) = Kept(folder)

    fun http(cookies: CookieStore) = GomHttp(origin, "4.0.0", "16", cookies, client)
}
