package io.github.quaint666.gom.core

import android.content.Context
import android.webkit.CookieManager
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import java.security.KeyStore
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** What only a phone has: Android Keystore and the web view's data. */
class PhoneTest {
    private val context: Context = InstrumentationRegistry.getInstrumentation().targetContext
    private val origin = "https://gom.example"

    // Requirement: SEC-29
    @Test
    fun the_cookies_are_sealed_under_a_keystore_key_where_no_backup_reaches() {
        phoneCookieStore(context, "phone-test").put(SESSION_COOKIE, "secret-session-value")

        val file = File(context.noBackupFilesDir, "phone-test.sealed")
        assertFalse(file.readText(Charsets.ISO_8859_1).contains("secret-session-value"))
        assertEquals("secret-session-value", phoneCookieStore(context, "phone-test")[SESSION_COOKIE])
        val keys = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        assertTrue(keys.containsAlias("gom.cookies"))
        // A key in Android Keystore never gives its bytes out.
        assertNull(keys.getKey("gom.cookies", null).encoded)
    }

    // Requirement: ACC-35
    @Test
    fun the_web_views_cookies_are_read_with_no_web_view_shown_and_deleted_with_its_site_data() {
        val cookies = CookieManager.getInstance()
        val set = CountDownLatch(1)
        onMain { cookies.setCookie(origin, "__Host-gom=s1; Secure; Path=/; HttpOnly; Max-Age=3600") { set.countDown() } }
        assertTrue(set.await(10, TimeUnit.SECONDS))
        // What the pages keep there: web storage and IndexedDB, where the encryption keys are.
        page("localStorage.setItem('draft','hello'); const r = indexedDB.open('gom-keys'); r.onupgradeneeded = () => r.result.createObjectStore('k');" +
            "r.onsuccess = () => { r.result.close(); document.title = 'done' }")

        val web = AndroidWebViewData(context)
        assertEquals("__Host-gom=s1", web.cookies(origin))
        web.delete()

        assertNull(web.cookies(origin))
        assertEquals("null,0", page("indexedDB.databases().then(d => document.title = localStorage.getItem('draft') + ',' + d.length)"))
    }

    private fun onMain(run: () -> Unit) = InstrumentationRegistry.getInstrumentation().runOnMainSync(run)

    /** Runs [script] in a page of Gom's origin and gives the title it sets. */
    private fun page(script: String): String {
        val done = CountDownLatch(1)
        var title = ""
        lateinit var view: WebView
        onMain {
            view = WebView(context)
            view.settings.javaScriptEnabled = true
            view.settings.domStorageEnabled = true
            view.webViewClient = WebViewClient()
            view.webChromeClient = object : android.webkit.WebChromeClient() {
                override fun onReceivedTitle(v: WebView, t: String) {
                    if (t != "start" && !t.startsWith("http") && t != "gom.example") { title = t; done.countDown() }
                }
            }
            view.loadDataWithBaseURL("$origin/", "<title>start</title><script>$script</script>", "text/html", "utf-8", null)
        }
        assertTrue("the page said nothing", done.await(20, TimeUnit.SECONDS))
        onMain { view.destroy() }
        return title
    }
}
