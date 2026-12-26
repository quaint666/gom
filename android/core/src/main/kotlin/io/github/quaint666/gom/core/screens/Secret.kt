package io.github.quaint666.gom.core.screens

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.os.PersistableBundle
import android.view.WindowManager
import androidx.activity.compose.LocalActivity
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.ui.platform.LocalView

/** How many things on screen ask for the window to be hidden: the last to go gives it back. */
private var hiding = 0

/** While this is on screen the window is kept out of screenshots, recordings and the recent-apps picture (E2E-115). */
@Composable
internal fun Hidden() {
    val window = LocalActivity.current?.window
    DisposableEffect(window) {
        if (hiding++ == 0) window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        onDispose { if (--hiding == 0) window?.clearFlags(WindowManager.LayoutParams.FLAG_SECURE) }
    }
}

/** While this is on screen the screen does not go off (E2E-118). */
@Composable
internal fun StayLit() {
    val view = LocalView.current
    DisposableEffect(view) {
        view.keepScreenOn = true
        onDispose { view.keepScreenOn = false }
    }
}

/** Copies a secret, marked so that Android shows no preview of it (E2E-116). */
internal fun copySecret(context: Context, secret: String) {
    val clip = ClipData.newPlainText("", secret)
    // ClipDescription.EXTRA_IS_SENSITIVE, by its value: the constant is from Android 13, older ones pass it over.
    clip.description.extras = PersistableBundle().apply { putBoolean("android.content.extra.IS_SENSITIVE", true) }
    context.getSystemService(ClipboardManager::class.java).setPrimaryClip(clip)
}
