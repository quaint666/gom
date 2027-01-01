package io.github.quaint666.gom.nativeapp

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri

/** Opens a link from a screen. "otpauth" opens the authenticator app (ACC-42). */
internal fun Context.browse(address: Uri, flags: Int = 0) {
    if (address.scheme == "https" || address.scheme == "mailto" || address.scheme == "otpauth") {
        start(Intent(Intent.ACTION_VIEW, address).addFlags(flags))
    }
}

/** A phone with nothing that opens it: nothing happens. */
internal fun Context.start(intent: Intent) {
    try {
        startActivity(intent)
    } catch (_: ActivityNotFoundException) {
    }
}
