package io.github.quaint666.gom.calls

/** The choices around sharing a screen (section 2f) that need no phone. */

/** Before Android 15 a viewer sees notifications and typed passwords, so Gom asks first; from 15 the system hides them. */
fun warnsBeforeSharing(sdk: Int): Boolean = sdk < 35

/** Your screen can be shared now: the call is answered, every device can show it, and neither side is sharing. */
val CallView.shareable: Boolean
    get() = (phase == Phase.CONNECTING || phase == Phase.ACTIVE) && screenPossible == true && !peerScreen && !sharing

/** Leaving the call screen floats it: there is a picture to look at, and you are not sharing (the window would be captured). */
val CallView.floats: Boolean get() = !sharing && (camera && video == true || peerCamera || peerScreen)

/**
 * Their share has just begun in a call that goes on, while the call screen is [away] (not shown, and not floating): the call's
 * notification then alerts, once for each share.
 */
fun alertsShare(before: CallView?, now: CallView, away: Boolean): Boolean =
    away && now.phase != Phase.ENDED && now.peerScreen && before?.peerScreen != true

/** The screen stays on while there is something to look at, or your screen is being shown; a voice call lets it sleep. */
val CallView.keepsScreenOn: Boolean get() =
    phase != Phase.INCOMING && phase != Phase.ENDED && (camera && video == true || peerCamera || peerScreen || sharing)

/** While your screen goes out, "Stop sharing" stands in a notification of its own: a button on the call's cannot be read on every phone. */
fun showsShareNotice(v: CallView?): Boolean = v != null && v.sharing && v.phase != Phase.ENDED
