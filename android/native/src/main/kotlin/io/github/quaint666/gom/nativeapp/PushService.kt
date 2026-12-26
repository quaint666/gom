package io.github.quaint666.gom.nativeapp

import android.annotation.SuppressLint
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import io.github.quaint666.gom.Notices
import io.github.quaint666.gom.Push
import io.github.quaint666.gom.Registration
import io.github.quaint666.gom.core.live.PhoneTimers
import io.github.quaint666.gom.core.notify.PushSetting

/**
 * FCM's side of the native app: as the released app's, but it takes no calls yet, so a ring is left alone and only a missed call
 * is shown.
 */
// Lint still asks for onNewToken, which FCM's installation-id mode never calls (it is deprecated for onRegistered).
@SuppressLint("MissingFirebaseInstanceTokenRefresh")
class PushService : FirebaseMessagingService() {
    private val gom get() = (application as NativeApp).gom

    override fun onRegistered(installationId: String) {
        val changed = Registration.fid(this).let { it != null && it != installationId }
        Registration.registered(this, installationId)
        // The first thing after an update may be a push: the sign-in is taken over before it is asked for (PLT-54).
        gom.carryOver()
        if (changed && gom.account.signedIn) PhoneTimers().use { timers ->
            PushSetting(gom.notices, timers) { method, path, body -> gom.http.send(method, path, body) }.renew(installationId)
        }
    }

    override fun onDeletedMessages() {
        gom.carryOver()
        if (gom.account.signedIn) Notices.catchUp(this)
    }

    override fun onMessageReceived(message: RemoteMessage) {
        gom.carryOver()
        if (!gom.account.signedIn) return
        val data = message.data
        if (data["t"] == "call-end") {
            val call = data["id"]?.takeIf { Push.isId(it) } ?: return
            if (data["outcome"] == "missed" || data["outcome"] == "busy") Notices.missedCall(this, call)
            return
        }
        when (val push = Push.parse(data)) {
            null -> Unit
            is Push.Recall -> Notices.recall(this, push)
            is Push.Read -> Notices.read(this, push)
            else -> Notices.show(this, push)
        }
    }
}
