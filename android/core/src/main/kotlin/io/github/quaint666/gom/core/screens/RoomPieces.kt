package io.github.quaint666.gom.core.screens

import android.content.pm.ActivityInfo
import androidx.activity.compose.BackHandler
import androidx.activity.compose.LocalActivity
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import io.github.quaint666.gom.core.Failure
import io.github.quaint666.gom.core.Gom
import io.github.quaint666.gom.core.calls.RoomFaceShown
import io.github.quaint666.gom.core.calls.RoomShown
import io.github.quaint666.gom.core.chats.RoomsApi
import io.github.quaint666.gom.core.rooms.AudioRoom
import io.github.quaint666.gom.core.say
import io.github.quaint666.gom.shared.Colours

private const val RING_MS = 150
private const val BAR_MS = 200

/** Headphones, as the pages' (`view/icons.tsx`): a group's audio rooms. */
internal val ICON_ROOMS = arrayOf("M4 18v-6a8 8 0 0 1 16 0v6", "M4 15h3v6H5a1 1 0 0 1 -1 -1zM20 15h-3v6h2a1 1 0 0 0 1 -1z")
private val MIC = arrayOf("M12 3a3 3 0 0 0 -3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0 -3 -3z", "M5 11a7 7 0 0 0 14 0", "M12 18v3")
private val MIC_CROSSED = arrayOf(*MIC, "M3 3l18 18")
private const val SHRINK = "M6 9l6 6 6-6"
/** A screen being shared. */
private val ICON_SHARE = arrayOf("M3 5h18v11H3z", "M8 20h8", "M12 13V8", "M9.5 10.5L12 8l2.5 2.5")
/** A phone being turned (`view/icons.tsx`). */
private val ICON_TURN = arrayOf("M9 4h6a1 1 0 0 1 1 1v14a1 1 0 0 1 -1 1H9a1 1 0 0 1 -1 -1V5a1 1 0 0 1 1 -1z", "M4 9a8 8 0 0 1 2 -5M6 4H3M6 4v3", "M20 15a8 8 0 0 1 -2 5M18 20h3M18 20v-3")

/** What has been asked of each group's rooms. [load] and the changes block: never on the main thread. */
class Rooms(private val api: RoomsApi) {
    private var lists by mutableStateOf(emptyMap<String, List<AudioRoom>>())

    fun load(group: String) {
        val got = api.list(group) ?: return
        synchronized(this) { lists = lists + (group to got) }
    }

    /** Null before they have been had. */
    fun of(group: String): List<AudioRoom>? = lists[group]

    fun make(group: String, name: String): Failure? = api.make(group, name)
    fun rename(room: String, name: String): Failure? = api.rename(room, name)
    fun delete(room: String): Failure? = api.delete(room)
}

/** The rooms' part of a group's list: who is in each, the way in, and a new one. [mayChange] offers an empty one's name and end. */
@Composable
internal fun RoomRows(gom: Gom, all: List<AudioRoom>?, here: String?, mayChange: (AudioRoom) -> Boolean, join: (AudioRoom) -> Unit,
    change: (AudioRoom) -> Unit, new: () -> Unit) {
    val words = LocalWords.current
    val look = LocalLook.current
    BasicText(words.rooms.title.uppercase(), Modifier.padding(horizontal = 8.dp, vertical = 4.dp).semantics { heading() },
        style = style(look.pair.muted, 13, FontWeight.SemiBold))
    for (room in all.orEmpty()) Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Row(Modifier.weight(1f).heightIn(min = 48.dp).clip(RoundedCornerShape(8.dp))
            .background(look.colour(if (room.id == here) look.pair.tint else look.pair.surface))
            .clickable(role = Role.Button) { join(room) }.semantics { selected = room.id == here }.padding(horizontal = 8.dp, vertical = 8.dp),
            horizontalArrangement = Arrangement.spacedBy(16.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(look.colour(look.pair.link), *ICON_ROOMS)
            Column(Modifier.weight(1f)) {
                BasicText(room.name, style = style(look.pair.text, 16), maxLines = 1, overflow = TextOverflow.Ellipsis)
                BasicText(if (room.people.isEmpty()) words.rooms.empty else room.people.joinToString { it.name },
                    style = style(look.pair.muted, 13), maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            Row(horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                for (person in room.people) Avatar(person.name, person.avatar, gom.pictures, 28.dp)
            }
        }
        if (mayChange(room)) {
            val said = words.rooms.change(room.name)
            Box(Modifier.size(48.dp).clip(CircleShape).clickable(role = Role.Button) { change(room) }.semantics { contentDescription = said },
                contentAlignment = Alignment.Center) { Icon(look.colour(look.pair.muted), "M12 5.5h.01", "M12 12h.01", "M12 18.5h.01") }
        }
    }
    if (all?.isEmpty() == true) Hint(words.rooms.none)
    Choice(words.rooms.new, arrayOf("M12 5v14", "M5 12h14"), act = new)
}

/** The name of a new room, or of one being changed, which can be deleted from here too. */
@Composable
internal fun RoomNameSheet(room: AudioRoom?, most: Int, busy: Boolean, failure: String?, save: (String) -> Unit, delete: () -> Unit,
    close: () -> Unit) {
    val words = LocalWords.current
    val name = rememberTextFieldState(room?.name.orEmpty())
    val title = if (room == null) words.rooms.new else words.rooms.rename
    fun typed() {
        val said = name.text.toString().trim()
        if (said.isNotEmpty() && !busy) save(said)
    }
    Sheet(title, close) {
        Column(Modifier.padding(vertical = 4.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            BasicText(title, Modifier.semantics { heading() }, style = style(LocalLook.current.pair.text, 18, FontWeight.SemiBold))
            ErrorBox(failure)
            Field(words.rooms.name, name, ContentType.PersonFullName, KeyboardType.Text, most = most.takeIf { it > 0 },
                placeholder = words.rooms.namePlaceholder, onDone = { typed() })
            Button(if (room == null) words.rooms.make else words.rooms.rename, enabled = !busy && name.text.isNotBlank()) { typed() }
            if (room != null) Button(words.rooms.delete, secondary = true, enabled = !busy, act = delete)
        }
    }
}

/** [content] with what the phone is in over it: a call's bar, and a room's screen or bar. */
@Composable
internal fun WithPhoneBars(gom: Gom, content: @Composable () -> Unit) = WithCallBar(gom.calls) { WithRoom(gom, content) }

/** [content] with the room this phone is in over it: its screen, or shrunk, a bar above (THR-22). */
@Composable
private fun WithRoom(gom: Gom, content: @Composable () -> Unit) {
    val here by remember(gom.rooms) { gom.rooms.here }.collectAsState(null)
    val room = here
    // A phone stays awake while there is a shared screen to look at, also with the room shrunk (THR-28).
    val view = LocalView.current
    val watching = room?.sharer != null
    DisposableEffect(watching) {
        if (watching) view.keepScreenOn = true
        onDispose { if (watching) view.keepScreenOn = false }
    }
    Box(Modifier.fillMaxSize()) {
        Column(Modifier.fillMaxSize()) {
            val bar = room != null && gom.roomShrunk
            if (bar) RoomBar(room, open = { gom.roomShrunk = false }, mute = gom.rooms::mute)
            Box(Modifier.weight(1f).fillMaxWidth().then(if (bar) Modifier.consumeWindowInsets(WindowInsets.statusBars) else Modifier)) {
                content()
            }
        }
        if (room != null && !gom.roomShrunk) RoomScreen(gom, room, shrink = { gom.roomShrunk = true })
    }
}

/** The bar of a shrunk room: its name, how many are in, one mute button; the rest of it opens the room. */
@Composable
private fun RoomBar(room: RoomShown, open: () -> Unit, mute: () -> Unit) {
    val words = LocalWords.current
    val look = LocalLook.current
    val opens = words.rooms.backTo(room.name)
    Row(Modifier.fillMaxWidth().comesIn(true, BAR_MS, from = (-48).dp).background(look.colour(look.pair.btn)).statusBarsPadding().heightIn(min = 48.dp),
        verticalAlignment = Alignment.CenterVertically) {
        Row(Modifier.weight(1f).heightIn(min = 48.dp).clickable(role = Role.Button, onClickLabel = opens, onClick = open).padding(start = 14.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(look.colour(Colours.onBtn), *ICON_ROOMS, size = 20.dp)
            // Their screen is not to be missed: it takes the place of the name, with the word that a tap shows it.
            BasicText(room.sharer?.let(words.calls::theyShare) ?: "${room.name} · ${words.rooms.people(room.others.size + 1)}",
                Modifier.weight(1f), style = style(Colours.onBtn, 14, FontWeight.SemiBold), maxLines = 1, overflow = TextOverflow.Ellipsis)
            BasicText(if (room.sharer != null) words.calls.watch else words.rooms.back, style = style(Colours.onBtn, 14, FontWeight.SemiBold))
        }
        val muted = words.calls.mute
        Box(Modifier.size(48.dp).clip(CircleShape).clickable(role = Role.Switch, onClick = mute)
            .semantics { contentDescription = muted; selected = room.muted }, contentAlignment = Alignment.Center) {
            Icon(look.colour(Colours.onBtn), *(if (room.muted) MIC_CROSSED else MIC), size = 22.dp)
        }
    }
}

private fun RoomShown.why(words: io.github.quaint666.gom.shared.Words): String? = problem?.let {
    when (it) {
        "need_mic" -> words.rooms.needMic
        "elsewhere" -> words.rooms.elsewhere
        else -> words.say(Failure(it))
    }
}

/**
 * The room's screen: a picture for everyone inside, a ring round who is talking, a crossed microphone on who is muted, and Leave
 * and Mute. The faces shrink as the room fills and never scroll; sideways, the buttons stand in a column on the right.
 */
@Composable
private fun RoomScreen(gom: Gom, room: RoomShown, shrink: () -> Unit) {
    val words = LocalWords.current
    val look = LocalLook.current
    val why = room.why(words)
    BackHandler { if (why == null) shrink() else gom.rooms.close() }
    val most = (gom.client.kept()?.limits?.get("roomPeople") as? Long)?.toInt() ?: 0
    val inside = room.others.size + 1
    val blocked = room.others.filter { it.blocked }.joinToString { it.person.name }
    BoxWithConstraints(Modifier.fillMaxSize().background(look.colour(look.pair.surface))
        .clickable(remember { MutableInteractionSource() }, indication = null) {}.semantics { paneTitle = room.name }) {
        val sideways = maxWidth > maxHeight
        val shared = room.screen?.takeIf { why == null }
        // The turn button locks the phone the other way; it is let go when their screen is no longer in front (THR-27).
        val activity = LocalActivity.current
        var turned by remember { mutableStateOf(false) }
        DisposableEffect(shared != null) {
            onDispose {
                if (turned) activity?.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
                turned = false
            }
        }
        fun turn() {
            turned = true
            activity?.requestedOrientation =
                if (sideways) ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT else ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
        }
        val head: @Composable () -> Unit = {
            Box(Modifier.fillMaxWidth()) {
                if (why == null) {
                    val said = words.calls.minimise
                    Box(Modifier.size(48.dp).clip(CircleShape).clickable(role = Role.Button, onClick = shrink)
                        .semantics { contentDescription = said }, contentAlignment = Alignment.Center) { Icon(look.colour(look.pair.text), SHRINK) }
                }
                Column(Modifier.fillMaxWidth().padding(horizontal = 48.dp, vertical = 8.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                    BasicText(room.name, Modifier.semantics { heading() }, style = style(look.pair.text, 22, FontWeight.SemiBold))
                    BasicText(why ?: if (room.joining) words.calls.connecting
                    else if (room.sharing) words.rooms.youShare
                    else room.sharer?.let(words.rooms::isSharing) ?: "${room.under} · ${words.rooms.of(inside, most)}",
                        style = style(look.pair.muted, 14, align = TextAlign.Center))
                }
            }
        }
        // Someone's screen takes the room the faces had; they go small beside or below it.
        val faces: @Composable () -> Unit = {
            if (why == null && !room.joining) {
                val across = if (shared != null) (if (sideways) 1 else 3) else if (sideways) (if (inside <= 4) 4 else 3) else 2
                val size = if (shared != null) (if (sideways) 40.dp else 60.dp)
                else if (sideways) (if (inside <= 4) 112.dp else 80.dp) else (if (inside <= 4) 128.dp else 100.dp)
                val all = room.others + RoomFaceShown(
                    io.github.quaint666.gom.core.rooms.RoomPerson("", words.common.you, null, room.muted), room.talking, connected = true,
                    blocked = false)
                Column(if (shared != null && sideways) Modifier.verticalScroll(rememberScrollState()) else Modifier.fillMaxWidth(),
                    verticalArrangement = Arrangement.spacedBy(if (shared != null) 8.dp else 16.dp),
                    horizontalAlignment = Alignment.CenterHorizontally) {
                    for (row in all.chunked(across)) Row(horizontalArrangement = Arrangement.spacedBy(if (sideways) 24.dp else 32.dp)) {
                        for (face in row) Face(gom, face, size)
                    }
                }
            }
        }
        val notes: @Composable () -> Unit = {
            if (why == null && blocked.isNotEmpty()) BasicText(words.rooms.blockedHere(blocked), Modifier.padding(8.dp),
                style = style(look.pair.text, 14, align = TextAlign.Center))
        }
        val buttons: @Composable () -> Unit = {
            if (why != null) RoundKey(words.common.close, ICON_CLOSE, look.colour(look.pair.bg), look.colour(look.pair.text), gom.rooms::close)
            else {
                RoundKey(words.rooms.leave, arrayOf(PHONE), look.colour(Colours.hang), look.colour(Colours.onBtn), gom.rooms::leave, turned = true)
                RoundKey(words.calls.mute, if (room.muted) MIC_CROSSED else MIC,
                    look.colour(if (room.muted) look.pair.text else look.pair.bg),
                    look.colour(if (room.muted) look.pair.surface else look.pair.text), gom.rooms::mute, on = room.muted)
                if (room.sharing) RoundKey(words.calls.stopShare, ICON_SHARE, look.colour(look.pair.text), look.colour(look.pair.surface),
                    gom.rooms::stopShare, on = true)
                else if (room.shareable) RoundKey(words.calls.share, ICON_SHARE, look.colour(look.pair.bg), look.colour(look.pair.text),
                    gom.rooms::share)
            }
        }
        // Their screen on a phone held sideways: the whole of the height, the faces in a column and a panel beside it (THR-27).
        if (sideways && shared != null) Row(Modifier.fillMaxSize()
            // Their screen has the whole height; only a cutout or bar at the sides takes from it.
            .windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Horizontal))) {
            gom.rooms.Screen(shared, Modifier.weight(1f).fillMaxHeight())
            Box(Modifier.width(76.dp).fillMaxHeight().windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Vertical)),
                contentAlignment = Alignment.Center) { faces() }
            Column(Modifier.width(176.dp).fillMaxHeight().background(look.colour(look.pair.bg))
                .windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Vertical)).padding(8.dp),
                horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(8.dp)) {
                val said = words.calls.minimise
                Box(Modifier.size(48.dp).clip(CircleShape).clickable(role = Role.Button, onClick = shrink)
                    .semantics { contentDescription = said }, contentAlignment = Alignment.Center) { Icon(look.colour(look.pair.text), SHRINK) }
                BasicText(room.name, Modifier.semantics { heading() }, style = style(look.pair.text, 14, FontWeight.SemiBold, TextAlign.Center),
                    maxLines = 1, overflow = TextOverflow.Ellipsis)
                room.sharer?.let { BasicText(words.rooms.isSharing(it), style = style(look.pair.muted, 12, align = TextAlign.Center), maxLines = 2) }
                notes()
                Spacer(Modifier.weight(1f))
                // Side by side, as the pages' panel: a phone's height does not hold them one under another.
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    RoundKey(words.calls.mute, if (room.muted) MIC_CROSSED else MIC,
                        look.colour(if (room.muted) look.pair.text else look.pair.surface),
                        look.colour(if (room.muted) look.pair.surface else look.pair.text), gom.rooms::mute, on = room.muted, small = true)
                    RoundKey(words.calls.turnUp, ICON_TURN, look.colour(look.pair.surface), look.colour(look.pair.text), ::turn, small = true)
                }
                RoundKey(words.rooms.leave, arrayOf(PHONE), look.colour(Colours.hang), look.colour(Colours.onBtn), gom.rooms::leave,
                    turned = true, small = true)
            }
        } else if (sideways) Row(Modifier.fillMaxSize().safeDrawingPadding().padding(12.dp)) {
            Column(Modifier.weight(1f), horizontalAlignment = Alignment.CenterHorizontally) {
                head()
                Spacer(Modifier.weight(1f))
                faces()
                Spacer(Modifier.weight(1f))
                notes()
            }
            Column(Modifier.width(96.dp).align(Alignment.CenterVertically), verticalArrangement = Arrangement.spacedBy(12.dp),
                horizontalAlignment = Alignment.CenterHorizontally) { buttons() }
        } else Column(Modifier.fillMaxSize().safeDrawingPadding().padding(16.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            head()
            if (shared != null) {
                gom.rooms.Screen(shared, Modifier.weight(1f).fillMaxWidth().padding(vertical = 8.dp))
                SmallButton(words.calls.turnSide, act = ::turn)
                faces()
            } else {
                Spacer(Modifier.size(24.dp))
                faces()
                Spacer(Modifier.weight(1f))
            }
            notes()
            Row(horizontalArrangement = Arrangement.spacedBy(36.dp), verticalAlignment = Alignment.Bottom) { buttons() }
        }
    }
}

@Composable
private fun Face(gom: Gom, face: RoomFaceShown, size: Dp) {
    val words = LocalWords.current
    val look = LocalLook.current
    val said = listOfNotNull(words.rooms.talking.takeIf { face.talking }, words.rooms.muted.takeIf { face.person.muted }).joinToString()
    Column(Modifier.width(size + 8.dp).semantics(mergeDescendants = true) { stateDescription = said },
        horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Box(Modifier.size(size + 8.dp), contentAlignment = Alignment.Center) {
            // It fades in and out as they start and stop, as the pages' does (UX-30).
            val ring by animateFloatAsState(if (face.talking) 1f else 0f, tween(RING_MS), label = "talking")
            if (ring > 0f) Box(Modifier.fillMaxSize().alpha(ring).border(4.dp, look.colour(look.pair.btn), CircleShape))
            Box(Modifier.alpha(if (face.connected) 1f else 0.5f)) { Avatar(face.person.name, face.person.avatar, gom.pictures, size) }
            if (face.person.muted) Box(Modifier.align(Alignment.TopEnd).clip(CircleShape).background(look.colour(look.pair.surface))
                .border(1.dp, look.colour(look.pair.border), CircleShape).padding(5.dp)) {
                Icon(look.colour(look.pair.text), *MIC_CROSSED, size = 16.dp)
            }
        }
        BasicText(face.person.name, style = style(look.pair.text, 14), maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

/** A round button with its word under it, as the call screen's. */
@Composable
private fun RoundKey(label: String, icon: Array<String>, fill: androidx.compose.ui.graphics.Color, ink: androidx.compose.ui.graphics.Color,
    act: () -> Unit, on: Boolean = false,
    /** The handset laid down, as on the call's end button. */
    turned: Boolean = false, small: Boolean = false) {
    val look = LocalLook.current
    Column(Modifier.widthIn(min = 76.dp).clip(RoundedCornerShape(16.dp)).clickable(role = Role.Button, onClick = act)
        .semantics(mergeDescendants = true) { selected = on }, horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Box(Modifier.size(if (small) 48.dp else 64.dp).clip(CircleShape).background(fill), contentAlignment = Alignment.Center) {
            Box(Modifier.rotate(if (turned) 135f else 0f)) { Icon(ink, *icon, size = 28.dp) }
        }
        BasicText(label, style = style(look.pair.text, 13))
    }
}
