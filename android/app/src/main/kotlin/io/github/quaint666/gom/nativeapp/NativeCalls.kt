package io.github.quaint666.gom.nativeapp

import android.content.Context
import android.content.Intent
import io.github.quaint666.gom.calls.CallActivity
import io.github.quaint666.gom.calls.CallService
import io.github.quaint666.gom.calls.Phase
import io.github.quaint666.gom.core.calls.PhoneCalls
import io.github.quaint666.gom.core.calls.ShrunkCall
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map

/** The native app's side of the calls: what its screens ask of the call code the released app is also built on. */
class NativeCalls(private val context: Context) : PhoneCalls {
    override val available = CallService.AVAILABLE

    // The call's screen covers the app's while it is in front, so a call going on is a shrunk one wherever these screens are seen.
    override val shrunk: Flow<ShrunkCall?> = CallService.view.map { v ->
        v?.takeIf { it.phase == Phase.OUTGOING || it.phase == Phase.CONNECTING || it.phase == Phase.ACTIVE }
            ?.let { ShrunkCall(it.peer.name, it.connectedAt, it.muted) }
    }

    override fun call(conversation: String, name: String, avatar: String?, video: Boolean) =
        context.startActivity(CallActivity.calling(context, conversation, name, avatar, video))

    override fun back() = context.startActivity(Intent(context, CallActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))

    override fun end() = CallService.hangUp(context)
}
