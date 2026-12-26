package io.github.quaint666.gom.calls

/**
 * Whether Android's call system is told of the call afresh: a new one, one taking the place of an ending still shown (which may
 * never have had an id), or their call taking the place of one this phone was making to them at the same moment.
 */
fun needsTelecom(before: CallView?, v: CallView): Boolean = before == null ||
    before.phase == Phase.ENDED && v.phase != Phase.ENDED ||
    before.mine && !v.mine ||
    before.id != v.id && before.id != null

/** What Back does on the call screen: what lies over the call closes first. */
enum class Back { CLOSE_WARNING, CLOSE_SHEET, MINIMISE }

fun backDoes(warning: Boolean, choosing: Boolean): Back = when {
    warning -> Back.CLOSE_WARNING
    choosing -> Back.CLOSE_SHEET
    else -> Back.MINIMISE
}

/** "Call back": after a video call the camera is asked for first, and the call is made whatever the answer (a refusal calls with voice). */
fun callingBack(video: Boolean, hasCamera: Boolean, askCamera: (then: () -> Unit) -> Unit, dial: () -> Unit) {
    if (video && !hasCamera) askCamera(dial) else dial()
}

/**
 * The name the ringing notification shows (CAL-16): none at the level "nothing" ([hidden], what the server says instead of it, also
 * stands until it has said), and none on a locked phone ([unnamed] then).
 */
fun ringingName(name: String, hidden: String?, phoneLocked: Boolean, unnamed: String): String = hidden ?: if (phoneLocked) unnamed else name
