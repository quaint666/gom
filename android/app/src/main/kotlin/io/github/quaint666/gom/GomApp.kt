package io.github.quaint666.gom

import android.app.Application
import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.core.net.toUri
import io.github.quaint666.gom.calls.CallService
import io.github.quaint666.gom.calls.R as CallsR
import io.github.quaint666.gom.core.GomHttp
import java.io.File

/** Starts what the whole app shares: the server's origin rule, the notifications, their channels and Firebase. */
class GomApp : Application() {
    override fun onCreate() {
        super.onCreate()
        shares = Shares(File(cacheDir, "shares"), session = { sessionOf(http.headers()["Cookie"]) })   // empties what a process that was stopped left
        Notices.host = object : NoticeHost {
            override fun get(path: String) = Requests.get(path)
            override fun post(path: String, json: String) = Requests.post(path, json)
            override fun open(context: Context, path: String) = Intent(context, MainActivity::class.java)
                .setAction(Intent.ACTION_VIEW).setData(origins.page(path).toUri())
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            override val receiver = NoticeReceiver::class.java
            override fun colour(context: Context) = context.getColor(CallsR.color.gom)
        }
        CallService.http = { http }
        Notices.channels(this)
        CallService.channels(this)
        Registration.start(this, BuildConfig.FIREBASE_PROJECT_ID, BuildConfig.FIREBASE_APP_ID, BuildConfig.FIREBASE_API_KEY,
            BuildConfig.FIREBASE_SENDER_ID)
    }

    companion object {
        val origins = Origins(BuildConfig.BASE_URL, BuildConfig.ALSO_ALLOW)

        /**
         * How everything outside a page asks Gom: calls, notifications, downloads. Its cookies are the web view's; the native app
         * gives it its own sealed ones instead. A build with no server set asks a name that is never a real site.
         */
        val http: GomHttp by lazy {
            val origin = origins.origin.ifEmpty { "https://gom.invalid" }
            GomHttp(origin, BuildConfig.VERSION_NAME, Build.VERSION.RELEASE.orEmpty(), WebViewCookies(origin))
        }

        /** What another app shared into Gom, until the person has chosen a conversation for it. */
        lateinit var shares: Shares
            private set

        /** Whether this build can get notifications: all four Firebase values were given when it was built. */
        val push: Boolean = listOf(BuildConfig.FIREBASE_PROJECT_ID, BuildConfig.FIREBASE_APP_ID, BuildConfig.FIREBASE_API_KEY,
            BuildConfig.FIREBASE_SENDER_ID).all { it.isNotEmpty() }
    }
}
