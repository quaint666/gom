package io.github.quaint666.gom.nativeapp

import android.app.Application
import io.github.quaint666.gom.Notices
import io.github.quaint666.gom.Registration
import io.github.quaint666.gom.calls.CallService
import io.github.quaint666.gom.calls.RoomService
import io.github.quaint666.gom.core.Gom
import io.github.quaint666.gom.core.send.GomHolder

class NativeApp : Application(), GomHolder {
    /** One for the process, so that a redrawn screen finds the same requests and the same kept answers. */
    override val gom: Gom by lazy {
        Gom.on(this, BuildConfig.BASE_URL, BuildConfig.VERSION_NAME).also {
            it.notices = notices
            it.calls = NativeCalls(this)
            it.rooms = NativeRooms(this)
        }
    }

    private val notices: NativeNotices by lazy { NativeNotices(this) { gom } }

    override fun onCreate() {
        super.onCreate()
        // Before any push or tap reaches the app: after a restart the process starts for one (NOT-22).
        Notices.host = notices
        CallService.http = { gom.http }
        notices.channels()
        CallService.channels(this)
        RoomService.channel(this)
        Registration.start(this, BuildConfig.FIREBASE_PROJECT_ID, BuildConfig.FIREBASE_APP_ID, BuildConfig.FIREBASE_API_KEY,
            BuildConfig.FIREBASE_SENDER_ID)
    }
}
