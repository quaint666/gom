package io.github.quaint666.gom

import io.github.quaint666.gom.calls.Frame
import io.github.quaint666.gom.calls.LiveSocket
import io.github.quaint666.gom.calls.HttpCallServer
import io.github.quaint666.gom.core.GomHttp
import io.github.quaint666.gom.core.SessionCookies
import java.net.InetAddress
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.cancel
import kotlinx.coroutines.runBlocking
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import okhttp3.HttpUrl
import okhttp3.OkHttpClient
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okhttp3.tls.HandshakeCertificates
import okhttp3.tls.HeldCertificate
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** What the app asks of Gom by itself (calls, their socket), with a sign-in from whatever holds it: the web view's jar or the app's own. */
class OwnRequestsTest {
    private val name = InetAddress.getByName("localhost").canonicalHostName
    private val certificate = HeldCertificate.Builder().addSubjectAlternativeName(name).build()
    private val server = MockWebServer().apply {
        useHttps(HandshakeCertificates.Builder().heldCertificate(certificate).build().sslSocketFactory())
        start()
    }
    private val origin = "https://$name:${server.port}"

    private class Held : SessionCookies {
        var cookie = "__Host-gom=s1"
        val taken = mutableListOf<String>()
        override fun header() = cookie
        override fun take(url: HttpUrl, setCookies: List<String>) { taken += setCookies }
    }

    private val held = Held()
    private val trusted = HandshakeCertificates.Builder().addTrustedCertificate(certificate.certificate).build()
    private val http = GomHttp(origin, "4.0.0", "16", held,
        OkHttpClient.Builder().sslSocketFactory(trusted.sslSocketFactory(), trusted.trustManager).build())
    private val scope = CoroutineScope(Dispatchers.Unconfined)

    @After
    fun stop() {
        scope.cancel()
        server.close()
    }

    private fun sent() = checkNotNull(server.takeRequest(5, TimeUnit.SECONDS)) { "no request reached the server" }

    // Requirement: PLT-37, SEC-2
    @Test
    fun a_call_step_names_the_apps_release_and_goes_with_its_sign_in() {
        server.enqueue(MockResponse.Builder().code(204).addHeader("Set-Cookie", "__Host-gom=s2; path=/; secure").build())

        runBlocking { HttpCallServer(http).hangUp("c1") }

        val request = sent()
        assertEquals("4.0.0", request.headers["Gom-App-Version"])
        assertEquals(origin, request.headers["Origin"])
        assertEquals("__Host-gom=s1", request.headers["Cookie"])
        // A renewed session is not lost.
        assertEquals(listOf("__Host-gom=s2; path=/; secure"), held.taken)
    }

    // Requirement: PLT-37
    @Test
    fun the_call_socket_names_the_apps_release_in_its_address() {
        // The server answers the close, and the test waits for both ends to be done: MockWebServer cannot shut down around a
        // socket that was closed on one side only.
        val closed = CountDownLatch(1)
        server.enqueue(MockResponse.Builder().webSocketUpgrade(object : WebSocketListener() {
            override fun onClosing(webSocket: WebSocket, code: Int, reason: String) { webSocket.close(1000, null) }
            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) = closed.countDown()
        }).build())
        val socket = LiveSocket(http, scope, Frame::parse, onFrame = {}, onOpen = {})

        socket.open()

        val request = sent()
        assertEquals("/ws?app=4.0.0", request.url.encodedPath + "?" + request.url.encodedQuery)
        assertEquals("__Host-gom=s1", request.headers["Cookie"])
        socket.close()
        assertTrue(closed.await(5, TimeUnit.SECONDS))
    }

    // Requirement: PLT-37
    @Test
    fun a_socket_closed_as_too_old_is_not_opened_again() {
        val answered = CountDownLatch(1)
        server.enqueue(MockResponse.Builder().webSocketUpgrade(object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: okhttp3.Response) { webSocket.close(4426, "app_update_required") }
            override fun onClosing(webSocket: WebSocket, code: Int, reason: String) = answered.countDown()
        }).build())

        LiveSocket(http, scope, Frame::parse, onFrame = {}, onOpen = {}).open()

        assertTrue(answered.await(5, TimeUnit.SECONDS))
        assertNull(http.socket())
    }
}
