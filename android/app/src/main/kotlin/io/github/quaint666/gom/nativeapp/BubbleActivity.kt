package io.github.quaint666.gom.nativeapp

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import io.github.quaint666.gom.Notices
import io.github.quaint666.gom.core.notify.tappedChat
import io.github.quaint666.gom.core.notify.tappedPath
import io.github.quaint666.gom.core.screens.BubbleScreen
import io.github.quaint666.gom.core.screens.LocalBrowse
import io.github.quaint666.gom.core.screens.LocalOnTop

/** One chat in a bubble over whatever else is on the phone (NOT-27). */
class BubbleActivity : ComponentActivity() {
    private var onTop by mutableStateOf(true)

    override fun onCreate(savedInstanceState: Bundle?) {
        val gom = (application as NativeApp).gom
        setTheme(splashThemes[gom.kept.palette] ?: R.style.Theme_Native_ngoc)
        super.onCreate(savedInstanceState)
        val chat = tappedPath(gom.origin, null, intent.dataString)?.let(::tappedChat)
        if (chat == null) {
            finish()
            return
        }
        enableEdgeToEdge()
        setContent {
            // A link leaves the bubble for the app that opens it.
            CompositionLocalProvider(LocalOnTop provides onTop, LocalBrowse provides { browse(it, Intent.FLAG_ACTIVITY_NEW_TASK) }) {
                BubbleScreen(gom, chat, full = { start(Notices.host.open(this, it)) }, back = { moveTaskToBack(true) },
                    gone = { finish() })
            }
        }
    }

    override fun onTopResumedActivityChanged(isTopResumedActivity: Boolean) {
        super.onTopResumedActivityChanged(isTopResumedActivity)
        onTop = isTopResumedActivity
    }
}
