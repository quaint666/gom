package io.github.quaint666.gom.nativeapp

import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import io.github.quaint666.gom.isShare
import io.github.quaint666.gom.sentBy
import io.github.quaint666.gom.core.DoorLink
import io.github.quaint666.gom.core.Gom
import io.github.quaint666.gom.core.playStore
import io.github.quaint666.gom.core.screens.GomScreens
import io.github.quaint666.gom.core.share.SHORTCUT_CHAT
import kotlin.concurrent.thread

class MainActivity : ComponentActivity() {
    /** The Gom link whose screen is still to be seen, as it was opened. */
    private var link by mutableStateOf<String?>(null)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        val gom = (application as NativeApp).gom
        // A screen redrawn after the app was ended finds the link it still had, not one already dealt with.
        link = if (savedInstanceState == null) intent?.dataString?.takeUnless { isShare(intent) } else savedInstanceState.getString(LINK)
        if (savedInstanceState == null) intent?.let { take(gom, it) }
        setContent {
            GomScreens(
                gom, browse = ::browse, update = { start(playStore(packageName.removeSuffix(".next"))) },
                link = link?.let { DoorLink.of(gom.origin, it) }, linkDone = { link = null },
            )
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        if (!isShare(intent)) intent.dataString?.let { link = it }
        take((application as NativeApp).gom, intent)
    }

    /** What another app shares (PLT-10), or the chat a tapped shortcut names (PLT-53): the screens take it from there. */
    private fun take(gom: Gom, intent: Intent) {
        val sent = sentBy(intent, packageName)
        if (sent != null) {
            val chosen = intent.getStringExtra(Intent.EXTRA_SHORTCUT_ID)
            val resolver = applicationContext.contentResolver
            // Copying a video takes a while: off the screen's thread.
            thread { gom.sharing.take(sent.words, sent.sources(resolver), chosen) }
        } else if (intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY == 0) {
            intent.getStringExtra(SHORTCUT_CHAT)?.let(gom.sharing::open)
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        outState.putString(LINK, link)
    }

    private fun browse(address: Uri) {
        // "otpauth" opens the authenticator app (ACC-42).
        if (address.scheme == "https" || address.scheme == "mailto" || address.scheme == "otpauth") start(Intent(Intent.ACTION_VIEW, address))
    }

    /** A phone with nothing that opens it: nothing happens. */
    private fun start(intent: Intent) {
        try {
            startActivity(intent)
        } catch (_: ActivityNotFoundException) {
        }
    }

    private companion object {
        const val LINK = "link"
    }
}
