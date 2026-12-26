package io.github.quaint666.gom

import android.annotation.SuppressLint
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import io.github.quaint666.gom.calls.CallService

/**
 * FCM's side: the installation id, and the data-only pushes the server sends (`PushSender`). Each brings only ids; the words are
 * fetched with the web view's session and shown at once, since a high-priority push that shows nothing lowers the app's priority.
 * A call (`call`) starts the call service, which rings; `call-end` stops it, and a missed call is then shown like a message.
 */
// Lint still asks for onNewToken, which FCM's installation-id mode never calls (it is deprecated for onRegistered).
@SuppressLint("MissingFirebaseInstanceTokenRefresh")
class PushService : FirebaseMessagingService() {
    override fun onRegistered(installationId: String) = Registration.registered(this, installationId)

    /** More waited than FCM keeps (a phone long off): what it would have closed is asked for. */
    override fun onDeletedMessages() = Notices.catchUp(this)

    override fun onMessageReceived(message: RemoteMessage) {
        if (CallService.push(this, message.data, message.priority == RemoteMessage.PRIORITY_HIGH)) return
        when (val push = Push.parse(message.data)) {
            null -> Unit
            is Push.Recall -> Notices.recall(this, push)
            is Push.Read -> Notices.read(this, push)
            else -> Notices.show(this, push)
        }
    }
}
