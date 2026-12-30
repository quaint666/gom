package io.github.quaint666.gom.core.calls

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import io.github.quaint666.gom.core.rooms.RoomPerson
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flowOf

/** Someone else in the room this phone is in. [blocked]: you blocked them (THR-9). */
data class RoomFaceShown(val person: RoomPerson, val talking: Boolean, val connected: Boolean, val blocked: Boolean)

/**
 * The room this phone is in. [problem] says why it is over, until closed: "need_mic", "in_call", "elsewhere", "network" or the
 * server's error code.
 */
data class RoomShown(
    val room: String,
    val name: String,
    /** The group's name. */
    val under: String,
    val others: List<RoomFaceShown> = emptyList(),
    val muted: Boolean = false,
    val talking: Boolean = false,
    val joining: Boolean = false,
    val problem: String? = null,
    /** Who else is sharing their screen, by name; and its picture, for [PhoneRooms.Screen]. */
    val sharer: String? = null,
    val screen: Any? = null,
    /** This phone's screen is going out, and whether it may be. */
    val sharing: Boolean = false,
    val shareable: Boolean = false,
)

/** What the screens need of being in an audio room. The app around them gives it (`NativeRooms` in `native/`), as [PhoneCalls]. */
interface PhoneRooms {
    val available: Boolean

    val here: Flow<RoomShown?>

    /** Goes into the room; the microphone is already allowed. */
    fun join(group: String, under: String, room: String, name: String)

    fun leave()

    fun mute()

    /** This phone's screen into the room: Android is asked first (THR-24, 26). */
    fun share() = Unit

    fun stopShare() = Unit

    /** The word of why the room is over has been read. */
    fun close()

    /** Draws a shared screen ([RoomShown.screen]). */
    @Composable
    fun Screen(screen: Any, modifier: Modifier)
}

/** A phone with no rooms: until the app gives its own. */
object NoRooms : PhoneRooms {
    override val available = false
    override val here: Flow<RoomShown?> = flowOf(null)
    override fun join(group: String, under: String, room: String, name: String) = Unit
    override fun leave() = Unit
    override fun mute() = Unit
    override fun close() = Unit
    @Composable
    override fun Screen(screen: Any, modifier: Modifier) = Unit
}
