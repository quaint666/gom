package io.github.quaint666.gom.nativeapp

import android.content.Context
import android.content.Intent
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import io.github.quaint666.gom.calls.CallService
import io.github.quaint666.gom.calls.RoomProblem
import io.github.quaint666.gom.calls.RoomScreenPicture
import io.github.quaint666.gom.calls.RoomService
import io.github.quaint666.gom.calls.RoomShareActivity
import io.github.quaint666.gom.calls.RoomView
import io.github.quaint666.gom.core.calls.PhoneRooms
import io.github.quaint666.gom.core.calls.RoomFaceShown
import io.github.quaint666.gom.core.calls.RoomShown
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.combine

/** The native app's side of the audio rooms: what its screens ask of the room's service. */
class NativeRooms(private val context: Context) : PhoneRooms {
    override val available = CallService.AVAILABLE

    /** Asked for without the microphone: the service cannot start, so the word of why is held here. */
    private val refused = MutableStateFlow<RoomShown?>(null)

    override val here: Flow<RoomShown?> = combine(RoomService.view, refused) { inside, without -> without ?: inside?.shown() }

    override fun join(group: String, under: String, room: String, name: String) {
        if (CallService.hasMic(context)) {
            refused.value = null
            RoomService.join(context, group, under, room, name)
        } else {
            RoomService.leave(context)
            refused.value = RoomShown(room, name, under, problem = "need_mic")
        }
    }

    override fun leave() {
        refused.value = null
        RoomService.leave(context)
    }

    override fun mute() = RoomService.mute(context)

    override fun share() = context.startActivity(Intent(context, RoomShareActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))

    override fun stopShare() = RoomService.stopShare(context)

    override fun close() {
        refused.value = null
        RoomService.close()
    }

    @Composable
    override fun Screen(screen: Any, modifier: Modifier) = RoomScreenPicture(screen, modifier)

    private fun RoomView.shown() = RoomShown(room, name, under, others.map { RoomFaceShown(it.person, it.talking, it.connected, it.blocked) },
        muted, talking, joining, problem?.let {
            when (it) {
                RoomProblem.NeedMic -> "need_mic"
                RoomProblem.InCall -> "in_call"
                RoomProblem.Elsewhere -> "elsewhere"
                is RoomProblem.Refused -> it.error ?: "network"
            }
        }, sharer, screen, sharing, shareable)
}
