package io.github.quaint666.gom.nativeapp

import android.app.Application
import io.github.quaint666.gom.core.Gom
import io.github.quaint666.gom.core.send.GomHolder

class NativeApp : Application(), GomHolder {
    /** One for the process, so that a redrawn screen finds the same requests and the same kept answers. */
    override val gom: Gom by lazy { Gom.on(this, BuildConfig.BASE_URL, BuildConfig.VERSION_NAME) }
}
