package io.github.quaint666.gom.calls

import android.app.PictureInPictureParams
import android.app.RemoteAction
import android.content.Context
import android.graphics.drawable.Icon
import android.util.Rational

/** Leaving Gom floats the room only while there is a shared screen to watch, with the room itself open (THR-29). */
fun roomFloats(v: RoomView?, shrunk: Boolean): Boolean = v != null && v.problem == null && v.screen != null && !shrunk

/** The floating window of a watched screen: entered as Gom is left while [floats], with mute and leave. */
fun roomFloatParams(context: Context, v: RoomView?, floats: Boolean): PictureInPictureParams {
    val muted = v?.muted == true
    fun action(icon: Int, label: Int, does: android.app.PendingIntent) =
        RemoteAction(Icon.createWithResource(context, icon), context.getString(label), context.getString(label), does)
    return PictureInPictureParams.Builder()
        .setAutoEnterEnabled(floats)
        .setAspectRatio(Rational(16, 9))
        .setActions(if (!floats) emptyList() else listOf(
            action(if (muted) R.drawable.ic_pip_mic_off else R.drawable.ic_pip_mic, R.string.call_mute, RoomService.button(context, mute = true)),
            action(R.drawable.ic_pip_end, R.string.room_leave, RoomService.button(context, mute = false)),
        ))
        .build()
}
