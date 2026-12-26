package io.github.quaint666.gom.core

import android.content.Context
import android.os.Looper
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.webkit.CookieManager
import android.webkit.WebStorage
import android.webkit.WebView
import androidx.webkit.WebStorageCompat
import androidx.webkit.WebViewFeature
import java.security.KeyStore
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey

private const val KEYSTORE = "AndroidKeyStore"
private const val COOKIE_KEY = "gom.cookies"
private const val DELETE_WAIT_SECONDS = 20L

/** The sign-in as this phone keeps it: sealed under an Android Keystore key, where no backup reaches (SEC-29). */
fun phoneCookieStore(context: Context, name: String = "session"): CookieStore =
    CookieStore(context.noBackupFilesDir.resolve("$name.sealed"), AesGcmSeal(::cookieKey))

/** A backup code not yet saved, sealed under the same key as the cookies (ACC-40). */
fun phoneBackupCodes(context: Context, name: String = "backup-code"): BackupCodes =
    BackupCodes(context.noBackupFilesDir.resolve("$name.sealed"), AesGcmSeal(::cookieKey))

/** The key that seals the cookies and a backup code: made the first time, and never leaving Android Keystore. */
private fun cookieKey(): SecretKey {
    val keys = KeyStore.getInstance(KEYSTORE).apply { load(null) }
    (keys.getKey(COOKIE_KEY, null) as SecretKey?)?.let { return it }
    val purposes = KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
    return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE).apply {
        init(KeyGenParameterSpec.Builder(COOKIE_KEY, purposes)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256).build())
    }.generateKey()
}

/** The web view's cookies and site data. Never call [delete] on the main thread: it waits for the main thread. */
class AndroidWebViewData(private val context: Context) : WebViewData {
    override fun cookies(origin: String): String? = CookieManager.getInstance().getCookie(origin)

    override fun delete() {
        check(Looper.myLooper() != Looper.getMainLooper()) { "delete() would wait for itself" }
        val done = CountDownLatch(1)
        context.mainExecutor.execute {
            if (WebViewFeature.isFeatureSupported(WebViewFeature.DELETE_BROWSING_DATA)) {
                WebStorageCompat.deleteBrowsingData(WebStorage.getInstance(), done::countDown)
            } else {
                // An older web view: each kind by its own call, the cookies last.
                WebStorage.getInstance().deleteAllData()
                WebView(context).apply { clearCache(true) }.destroy()
                CookieManager.getInstance().removeAllCookies { done.countDown() }
            }
        }
        // Not finished in time, or stopped halfway: what is left is deleted at a later start.
        done.await(DELETE_WAIT_SECONDS, TimeUnit.SECONDS)
        CookieManager.getInstance().flush()
    }
}
