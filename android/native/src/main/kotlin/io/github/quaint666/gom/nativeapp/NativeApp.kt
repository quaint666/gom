package io.github.quaint666.gom.nativeapp

import android.app.Application
import io.github.quaint666.gom.core.Gom

class NativeApp : Application() {
    /** One for the process, so that a redrawn screen finds the same requests and the same kept answers. */
    val gom: Gom by lazy { Gom.on(this, BuildConfig.BASE_URL, BuildConfig.VERSION_NAME) }
}
