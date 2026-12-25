package io.github.quaint666.gom.core

import java.io.File
import java.net.InetAddress
import java.util.concurrent.TimeUnit
import javax.crypto.KeyGenerator
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import okhttp3.OkHttpClient
import okhttp3.tls.HandshakeCertificates
import okhttp3.tls.HeldCertificate

/** A software key in place of Android Keystore's, which only a phone has (SealedStoreTest, on the emulator, uses that one). */
fun testSeal(): Seal {
    val key = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()
    return AesGcmSeal { key }
}

/** A Gom server on this machine, over https, that answers what a test queues. */
class Server : AutoCloseable {
    private val name = InetAddress.getByName("localhost").canonicalHostName
    private val certificate = HeldCertificate.Builder().addSubjectAlternativeName(name).build()
    private val trusted = HandshakeCertificates.Builder().addTrustedCertificate(certificate.certificate).build()
    private val server = MockWebServer().apply {
        useHttps(HandshakeCertificates.Builder().heldCertificate(certificate).build().sslSocketFactory())
        start()
    }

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

    fun stop() = server.close()

    override fun close() = server.close()

    fun cookies(folder: File, seal: Seal = testSeal()) = CookieStore(File(folder, "session.sealed"), seal)

    fun kept(folder: File) = Kept(folder)

    fun http(cookies: CookieStore) = GomHttp(origin, "4.0.0", "16", cookies, client)
}
