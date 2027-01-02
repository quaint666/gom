package io.github.quaint666.gom.nativeapp

import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.res.Configuration
import android.net.Uri
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.lifecycle.lifecycleScope
import io.github.quaint666.gom.Registration
import io.github.quaint666.gom.calls.Readiness
import io.github.quaint666.gom.calls.RoomScreenPicture
import io.github.quaint666.gom.calls.RoomService
import io.github.quaint666.gom.calls.roomFloatParams
import io.github.quaint666.gom.calls.roomFloats
import io.github.quaint666.gom.core.DoorLink
import io.github.quaint666.gom.core.Gom
import io.github.quaint666.gom.core.notify.tappedPath
import io.github.quaint666.gom.core.playStore
import io.github.quaint666.gom.core.screens.GomScreens
import io.github.quaint666.gom.core.screens.LocalOnTop
import io.github.quaint666.gom.core.share.SHORTCUT_CHAT
import io.github.quaint666.gom.isShare
import io.github.quaint666.gom.sentBy
import kotlin.concurrent.thread
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.launch

private val splashThemes = mapOf(
    "ngoc" to R.style.Theme_Native_ngoc, "la" to R.style.Theme_Native_la, "troi" to R.style.Theme_Native_troi,
    "man" to R.style.Theme_Native_man, "nghe" to R.style.Theme_Native_nghe,
    "son" to R.style.Theme_Native_son,
)

class MainActivity : ComponentActivity() {
    /** The Gom link whose screen is still to be seen, as it was opened. */
    private var link by mutableStateOf<String?>(null)

    /** The path the tapped notification names, until the screens have opened it. */
    private var tapped by mutableStateOf<String?>(null)

    /** The window is the small floating one: only the screen being watched is drawn in it (THR-29). */
    private var floating by mutableStateOf(false)

    /** Whether this window is the one on top: not while a bubble is open over it. */
    private var onTop by mutableStateOf(true)

    override fun onCreate(savedInstanceState: Bundle?) {
        // The window before the first screen is drawn is in the chosen colour too (SET-17).
        setTheme(chosenTheme())
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        val gom = (application as NativeApp).gom
        // A screen redrawn after the app was ended finds the link it still had, not one already dealt with.
        // Opened again from the recent apps, an old tap is not followed once more.
        val fresh = savedInstanceState == null && intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY == 0
        val named = tappedPath(gom.origin, intent.getStringExtra(TAPPED), intent.dataString)
        tapped = if (fresh) named else savedInstanceState?.getString(TAPPED)
        link = if (savedInstanceState == null) intent.dataString?.takeIf { named == null && !isShare(intent) }
            else savedInstanceState.getString(LINK)
        if (savedInstanceState == null) take(gom, intent)
        lifecycleScope.launch {
            var could = false
            combine(RoomService.view, snapshotFlow { gom.roomShrunk }) { room, shrunk -> room to roomFloats(room, shrunk) }
                .collect { (room, floats) ->
                    setPictureInPictureParams(roomFloatParams(this@MainActivity, room, floats))
                    // Their screen went while floating: there is nothing to show, so the window goes too.
                    if (could && !floats && isInPictureInPictureMode) moveTaskToBack(false)
                    could = floats
                }
        }
        setContent {
            CompositionLocalProvider(LocalOnTop provides onTop) {
                GomScreens(
                    gom, browse = ::browse, update = { start(playStore(packageName)) },
                    link = link?.let { DoorLink.of(gom.origin, it) }, linkDone = { link = null },
                    tapped = tapped, tappedDone = { tapped = null },
                )
            }
            // Over the screens, which stay as they are under it.
            if (floating) {
                val room by RoomService.view.collectAsState()
                room?.screen?.let { RoomScreenPicture(it, Modifier.fillMaxSize().background(Color.Black)) }
            }
        }
    }

    override fun onTopResumedActivityChanged(isTopResumedActivity: Boolean) {
        super.onTopResumedActivityChanged(isTopResumedActivity)
        onTop = isTopResumedActivity
    }

    override fun onPictureInPictureModeChanged(isInPictureInPictureMode: Boolean, newConfig: Configuration) {
        super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig)
        floating = isInPictureInPictureMode
    }

    override fun onResume() {
        super.onResume()
        // What could stop calls ringing here, said once each, only with notifications on (CAL-41).
        val gom = (application as NativeApp).gom
        if (gom.account.signedIn && Registration.fid(this) != null) Readiness.next(this)?.let { Readiness.show(this, it) }
    }

    private fun chosenTheme() = splashThemes[(application as NativeApp).gom.kept.palette] ?: R.style.Theme_Native_ngoc

    /** The next opening is in the colour chosen by now (SET-17); Android keeps this until it is told otherwise. */
    override fun onStop() {
        super.onStop()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            splashScreen.setSplashScreenTheme(chosenTheme())
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        val gom = (application as NativeApp).gom
        val path = tappedPath(gom.origin, intent.getStringExtra(TAPPED), intent.dataString)
        if (path != null) tapped = path else if (!isShare(intent)) intent.dataString?.let { link = it }
        take(gom, intent)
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
        outState.putString(TAPPED, tapped)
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
