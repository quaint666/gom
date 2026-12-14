package io.github.quaint666.gom.calls

import android.app.Activity
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.key
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.min
import androidx.compose.ui.unit.sp
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import io.github.quaint666.gom.R
import org.webrtc.VideoTrack

/** The panel's own dark colours, light or dark as the phone is: it stands beside a picture. */
internal object SideColours {
    val ground = Color(0xFF161B19)
    val edge = Color(0xFF2C3330)
    val key = Color(0xFF2A322F)
}

private val WIDTH = 136.dp
/** Below this height (times the text's scale) the panel scrolls, with their picture at [SHORT_FACE], so no button is ever cut. */
private val SHORT = 300.dp
private val SHORT_FACE = 68.dp

/**
 * Their shared screen on a phone held sideways (section 2f): the screen at full height, Android's bars away until swiped for, and a
 * panel beside it with who, their camera (yours small on it), the buttons and the end of the call. Nothing hides on a tap.
 */
@Composable
internal fun SidePanel(v: CallView, routes: Routes, pictures: VideoFeeds.Pictures, c: Palette, act: CallActions, onChooseRoute: (Boolean) -> Unit) {
    FullHeight()
    Row(Modifier.fillMaxSize().background(Color.Black)) {
        Box(Modifier.weight(1f).fillMaxHeight().padding(safeArea(WindowInsetsSides.Start))) {
            pictures.screen?.let { ScreenPicture(it, Modifier.fillMaxSize()) }
            // What is otherwise said above the buttons lies over the bottom of the screen.
            if (v.downSince != null || v.cameraRefused || v.cameraStopped || v.screenProblem != null) {
                Column(Modifier.align(Alignment.BottomCenter).padding(12.dp).clip(RoundedCornerShape(16.dp)).background(Color(0x99000000))
                    .padding(start = 12.dp, end = 12.dp, top = 8.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                    Notes(v, going = true, c)
                }
            }
        }
        Box(Modifier.width(1.dp).fillMaxHeight().background(SideColours.edge))
        BoxWithConstraints(Modifier.fillMaxHeight().background(SideColours.ground)
            // Android keeps the status bar over a call that goes on, whatever the app asks: the panel stays under it.
            .padding(safeArea(WindowInsetsSides.End + WindowInsetsSides.Vertical, underStatusBar = true))) {
            val short = maxHeight < SHORT * LocalDensity.current.fontScale
            Column(Modifier.width(WIDTH).fillMaxHeight().then(if (short) Modifier.verticalScroll(rememberScrollState()) else Modifier)
                .padding(horizontal = 8.dp, vertical = 6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Head(v, c, act.minimise)
                Face(v, pictures, c, act, if (short) Modifier.height(SHORT_FACE) else Modifier.weight(1f))
                Keys(v, routes, act, onChooseRoute)
                End(c, act.hangUp)
            }
        }
    }
}

/**
 * Android's status and navigation bars are asked away while this is shown; a swipe from the edge brings them for a moment. While a
 * call goes on Android's own system screen keeps the status bar drawn all the same.
 */
@Composable
private fun FullHeight() {
    val view = LocalView.current
    DisposableEffect(view) {
        val bars = (view.context as? Activity)?.let { WindowCompat.getInsetsController(it.window, view) }
        bars?.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        bars?.hide(WindowInsetsCompat.Type.systemBars())
        onDispose { bars?.show(WindowInsetsCompat.Type.systemBars()) }
    }
}

/** The way out, beside their name and the time. */
@Composable
private fun Head(v: CallView, c: Palette, minimise: () -> Unit) {
    val label = stringResource(R.string.call_minimise)
    Row(verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(48.dp).clip(CircleShape).background(SideColours.key).clickable(role = Role.Button, onClick = minimise)
            .semantics { contentDescription = label }, contentAlignment = Alignment.Center) {
            Icon(Icons.chevronDown, c.text, 22.dp)
        }
        Spacer(Modifier.width(6.dp))
        Column {
            BasicText(v.peer.name, maxLines = 1, overflow = TextOverflow.Ellipsis, style = TextStyle(color = c.text, fontSize = 14.sp, fontWeight = FontWeight.Bold))
            Status(v, c, narrow = true)
        }
    }
}

/**
 * Their camera in the height that is left (their picture while it is off), yours small in its corner while it is on, with front or
 * back beside it on a phone with two. Both cameras are drawn over their screen, which pinched larger may reach under the panel, and
 * yours is made again when theirs changes, so that it stays on top.
 */
@Composable
private fun Face(v: CallView, pictures: VideoFeeds.Pictures, c: Palette, act: CallActions, modifier: Modifier) {
    val theirs: VideoTrack? = pictures.theirs?.takeIf { v.peerCamera }
    val mine = pictures.mine
    BoxWithConstraints(modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)).background(SideColours.key), contentAlignment = Alignment.Center) {
        if (theirs != null) VideoView(theirs, Modifier.fillMaxSize(), onTop = true, onShape = ::theirsShape)
        else Avatar(v.peer.name, v.peer.avatar, c, short = true, size = min(72.dp, maxHeight))
        if (mine != null) {
            val wide = pictures.mineWide
            key(theirs) {
                VideoView(mine, Modifier.align(Alignment.BottomEnd).padding(4.dp).size(if (wide) 60.dp else 44.dp, if (wide) 44.dp else 60.dp),
                    mirror = pictures.front, onTop = true, onShape = ::mineShape)
            }
            if (pictures.several) {
                val label = stringResource(R.string.call_flip)
                Box(Modifier.align(Alignment.BottomStart).padding(4.dp).size(48.dp).clip(CircleShape).background(Color(0x99000000))
                    .clickable(role = Role.Button, onClick = act.flip).semantics { contentDescription = label }, contentAlignment = Alignment.Center) {
                    Icon(Icons.flip, c.text, 22.dp)
                }
            }
        }
    }
}

private class Key(val icon: List<String>, val label: String, val on: Boolean, val pressed: Boolean?, val faded: Boolean = false, val press: () -> Unit)

/** Camera, speaker, microphone and turning back upright, two to a row; one left alone sits in the middle. */
@Composable
private fun Keys(v: CallView, routes: Routes, act: CallActions, onChooseRoute: (Boolean) -> Unit) {
    val speaker = speakerKey(routes, act, onChooseRoute)
    val on = v.camera && v.video != false
    val keys = listOfNotNull(
        if (v.video == null) null
        else Key(if (on) Icons.camera else Icons.cameraOff, stringResource(R.string.call_camera), on, on, faded = v.video == false) { act.camera(!on) },
        Key(speaker.icon, speaker.label, speaker.on, speaker.pressed, press = speaker.press),
        Key(if (v.muted) Icons.micOff else Icons.mic, stringResource(R.string.call_mute), v.muted, v.muted) { act.mute(!v.muted) },
        Key(Icons.turn, stringResource(R.string.call_turn_up), false, null) { act.turn(false) },
    )
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        for (row in keys.chunked(2)) Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.Center) {
            for (k in row) RoundKey(k, (WIDTH - 16.dp) / 2)
        }
    }
}

@Composable
private fun RoundKey(k: Key, width: Dp) {
    // No rounded clip round the whole button: its corners would cut into words as wide as the column.
    Column(Modifier.width(width).alpha(if (k.faded) .55f else 1f).clickable(role = Role.Button, onClick = k.press)
        .semantics { k.pressed?.let { selected = it } }, horizontalAlignment = Alignment.CenterHorizontally) {
        Box(Modifier.size(48.dp).clip(CircleShape).background(if (k.on) Color.White else SideColours.key), contentAlignment = Alignment.Center) {
            Icon(k.icon, if (k.on) Color.Black else Color.White, 22.dp)
        }
        Spacer(Modifier.height(3.dp))
        BasicText(k.label, maxLines = 2, overflow = TextOverflow.Ellipsis, style = TextStyle(color = Color.White, fontSize = 13.sp, textAlign = TextAlign.Center))
    }
}

/** The end of the call, across the panel. */
@Composable
private fun End(c: Palette, hangUp: () -> Unit) {
    Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).clip(CircleShape).background(c.hang).clickable(role = Role.Button, onClick = hangUp),
        horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically) {
        Icon(Icons.call, Color.White, 22.dp, rotate = true)
        Spacer(Modifier.width(8.dp))
        BasicText(stringResource(R.string.call_end), style = TextStyle(color = Color.White, fontSize = 14.sp, fontWeight = FontWeight.SemiBold))
    }
}
