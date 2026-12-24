package io.github.quaint666.gom.calls

import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import io.github.quaint666.gom.GomApp
import io.github.quaint666.gom.R
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import kotlinx.coroutines.delay
import org.webrtc.RendererCommon
import kotlinx.coroutines.flow.update
import org.webrtc.SurfaceViewRenderer
import org.webrtc.VideoTrack

/** The page's colours (`gom.css`), light or dark as the phone is; `CallColorsTest` keeps them the same. */
internal data class Palette(
    val bg: Color, val surface: Color, val text: Color, val muted: Color, val border: Color, val tint: Color, val link: Color,
    val btn: Color, val hang: Color, val warnBg: Color, val warnText: Color, val warnBorder: Color,
)

@Composable
internal fun palette(): Palette = Palette(colorResource(R.color.page), colorResource(R.color.call_surface), colorResource(R.color.call_text),
    colorResource(R.color.call_muted), colorResource(R.color.call_border), colorResource(R.color.call_tint), colorResource(R.color.call_link),
    colorResource(R.color.gom), colorResource(R.color.call_hang), colorResource(R.color.call_warn_bg), colorResource(R.color.call_warn_text),
    colorResource(R.color.call_warn_border))

/** The page's icons (`Scripts/view/icons.tsx`, and the mockups' for the sound routes): 24-unit strokes. */
internal object Icons {
    val chat = listOf("M4 5h16v11H11l-4 4v-4H4z")
    val call = listOf("M5 4h4l2 5-2.5 1.5a11 11 0 005 5L15 13l5 2v4a2 2 0 01-2 2A16 16 0 013 6a2 2 0 012-2z")
    val mic = listOf("M12 3a3 3 0 00-3 3v6a3 3 0 006 0V6a3 3 0 00-3-3z", "M5 11a7 7 0 0014 0", "M12 18v3")
    val micOff = mic + "M3 3l18 18"
    val chevronDown = listOf("M6 9l6 6 6-6")
    val camera = listOf("M4 7h10a1 1 0 011 1v8a1 1 0 01-1 1H4a1 1 0 01-1-1V8a1 1 0 011-1z", "M15 10.5l6-3.5v10l-6-3.5")
    val cameraOff = camera + "M3 3l18 18"
    val flip = listOf("M20 8a8 8 0 00-14-2L4 8", "M4 3v5h5", "M4 16a8 8 0 0014 2l2-2", "M20 21v-5h-5")
    val wifiOff = listOf("M2 8.8a15 15 0 0120 0", "M5 12.5a10 10 0 0114 0", "M8.5 16a5 5 0 017 0", "M12 19.5h.01", "M3 3l18 18")
    val check = listOf("M5 12.5l4.5 4.5L19 7.5")
    val close = listOf("M6 6l12 12", "M18 6L6 18")
    val speaker = listOf("M4 9h4l5-4v14l-5-4H4z", "M16.5 8.5a5 5 0 010 7M19 6a8.5 8.5 0 010 12")
    val bluetooth = listOf("M7 7l10 10-5 4V3l5 4L7 17")
    val phone = listOf("M8 3h8a1 1 0 011 1v16a1 1 0 01-1 1H8a1 1 0 01-1-1V4a1 1 0 011-1z", "M11 18h2")
    val headset = listOf("M4 15v-3a8 8 0 0116 0v3", "M4 15h3v5H4z", "M17 15h3v5h-3z")
    val lock = listOf("M6 11h12v9H6z", "M8.5 11V8a3.5 3.5 0 017 0v3")
    private val monitor = listOf("M3 5h18v11H3z", "M8 20h8M12 16v4")
    val screenShare = monitor + "M12 13V8M9.5 10.5L12 8l2.5 2.5"
    val screenStop = monitor + "M9.5 8l5 5M14.5 8l-5 5"
    val turn = listOf("M7 7h10a1 1 0 011 1v8a1 1 0 01-1 1H7a1 1 0 01-1-1V8a1 1 0 011-1z", "M3 9a9 9 0 016-6M9 3H6M9 3v3", "M21 15a9 9 0 01-6 6M15 21h3M15 21v-3")
}

@Composable
internal fun Icon(paths: List<String>, tint: Color, size: Dp = 24.dp, rotate: Boolean = false) {
    val parsed = remember(paths) { paths.map { PathParser().parsePathString(it).toPath() } }
    Canvas(Modifier.size(size)) {
        val k = this.size.minDimension / 24f
        scale(k, pivot = Offset.Zero) {
            // The end button's handset lies down, as the page turns it (`.rb.hang .i`).
            rotate(if (rotate) 135f else 0f, pivot = Offset(12f, 12f)) {
                for (p in parsed) drawPath(p, tint, style = Stroke(width = 1.8f, cap = StrokeCap.Round, join = StrokeJoin.Round))
            }
        }
    }
}

private fun routeIcon(kind: RouteKind?) = when (kind) {
    RouteKind.BLUETOOTH -> Icons.bluetooth
    RouteKind.HEADSET -> Icons.headset
    RouteKind.EARPIECE -> Icons.phone
    else -> Icons.speaker
}

/**
 * A call, full screen (mockups 21 to 28): who, what is happening, and one row of buttons. [locked]: shown over the lock screen, where
 * [hiddenTitle] stands in for the name when the person's notification level names nobody (decision 8, mockup 22). Video (section 2c):
 * the camera button at the top right, your picture small under it, theirs filling the screen; [floating] is the picture-in-picture
 * window, which shows only the picture. While they share their screen, it takes the call ([SharedScreen]; sideways, [SidePanel]).
 */
@Composable
fun CallScreen(
    view: CallView?,
    routes: Routes,
    locked: Boolean,
    hiddenTitle: String?,
    act: CallActions,
    chooseRoute: Boolean,
    pictures: VideoFeeds.Pictures = VideoFeeds.Pictures(),
    floating: Boolean = false,
    onChooseRoute: (Boolean) -> Unit,
) {
    val v = view
    val going = v != null && v.phase in setOf(Phase.OUTGOING, Phase.CONNECTING, Phase.ACTIVE)
    val theirs = pictures.theirs?.takeIf { going && v.peerCamera == true }
    val mine = pictures.mine?.takeIf { going }
    val screen = pictures.screen?.takeIf { going && v.peerScreen }
    if (floating) {
        Box(Modifier.fillMaxSize().background(Color.Black), contentAlignment = Alignment.Center) {
            when {
                screen != null -> ScreenPicture(screen, Modifier.fillMaxSize())
                theirs != null -> VideoView(theirs, Modifier.fillMaxSize(), onShape = ::theirsShape)
                mine != null -> VideoView(mine, Modifier.fillMaxSize(), mirror = pictures.front, onShape = ::mineShape)
                else -> Avatar(v?.peer?.name.orEmpty(), v?.peer?.avatar, palette(), short = true)
            }
        }
        return
    }
    val plain = palette()
    // Over their picture everything is white on dark glass, so it reads on any picture.
    val c = if (theirs == null && screen == null) plain else plain.copy(text = Color.White, muted = Color.White, surface = Color(0x66000000), border = Color.Transparent, bg = Color.Black)
    val dark = isSystemInDarkTheme()
    val ringing = v == null || v.phase == Phase.INCOMING
    val overLock = locked && ringing
    // Nobody named on the lock screen at the "nothing" level (mockup 22), or before the server has said who calls.
    val anonymous = overLock && (hiddenTitle != null || v == null)
    val name = if (anonymous) stringResource(R.string.call_incoming) else v?.peer?.name.orEmpty()
    BoxWithConstraints(Modifier.fillMaxSize().background(Brush.verticalGradient(0f to plain.tint, 0.62f to plain.bg))) {
        // A short screen (a phone on its side): smaller, and scrolling, so the buttons and their words always fit.
        val short = maxHeight < 560.dp
        val lift = maxHeight * 0.13f
        // Sideways, their screen has the full height and everything else stands in a panel beside it (section 2f).
        val panel = screen != null && v != null && maxWidth > maxHeight
        if (panel) SidePanel(v, routes, pictures, c, act, onChooseRoute)
        else if (screen != null && v != null) SharedScreen(screen,
            header = { SharingHeader(v, c, act.minimise) },
            cameras = { long, narrow ->
                if (theirs != null) CameraTile(theirs, pictures.theirsWide, mirror = false, long, narrow, Modifier, ::theirsShape)
                if (mine != null) CameraTile(mine, pictures.mineWide, mirror = pictures.front, long, narrow, Modifier, ::mineShape)
            },
            controls = {
                Notes(v, going, c)
                TurnButton(c) { act.turn(true) }
                Controls(v, routes, c, act, onChooseRoute)
            })
        else {
            if (theirs != null) VideoView(theirs, Modifier.fillMaxSize(), onShape = ::theirsShape)
            Column(Modifier.fillMaxSize().padding(safeArea()).then(if (short) Modifier.verticalScroll(rememberScrollState()) else Modifier)
                .padding(horizontal = 24.dp, vertical = 12.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                if (overLock) Clock(c)
                else Header(c, showMinimise = v != null && v.phase in setOf(Phase.OUTGOING, Phase.CONNECTING, Phase.ACTIVE), act.minimise)
                Spacer(Modifier.height(if (short) 8.dp else if (overLock) 28.dp else 40.dp))
                if (anonymous) Anonymous(c, short) else if (theirs == null) Avatar(name, v?.peer?.avatar, c, short)
                if (theirs == null) Spacer(Modifier.height(18.dp))
                BasicText(name, style = TextStyle(color = c.text, fontSize = if (theirs == null) 28.sp else 18.sp, fontWeight = FontWeight.Bold, textAlign = TextAlign.Center))
                Spacer(Modifier.height(if (theirs == null) 12.dp else 2.dp))
                if (anonymous) Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(Icons.lock, c.muted, 18.dp)
                    Spacer(Modifier.width(8.dp))
                    BasicText(stringResource(R.string.call_unlock_to_see), style = TextStyle(color = c.muted, fontSize = 16.sp))
                } else Status(v, c)
                Spacer(if (short) Modifier.height(20.dp) else Modifier.weight(1f))
                Notes(v, going, c)
                Controls(v, routes, c, act, onChooseRoute)
                // Ringing, the two buttons sit higher, nearer the thumb (about a fifth of the way up, as Zalo has them), not at the very bottom.
                if (ringing && !short) Spacer(Modifier.height(lift))
            }
        }
        if (!panel) CameraTools(v, mine != null && pictures.several, c, act)
        if (screen == null && mine != null) CameraTile(mine, pictures.mineWide, mirror = pictures.front, 148.dp, 104.dp,
            Modifier.align(Alignment.TopEnd).padding(safeArea()).padding(top = 76.dp, end = 14.dp), ::mineShape)
        if (chooseRoute && v != null) RouteSheet(routes, c, dark, onPick = { act.route(it); onChooseRoute(false) }, onDismiss = { onChooseRoute(false) })
    }
}

/** What stands above the buttons: the word on a network change, why your camera is off, and what became of sharing your screen. */
@Composable
internal fun Notes(v: CallView?, going: Boolean, c: Palette) {
    if (v?.downSince != null) Note(stringResource(R.string.call_reconnect_note), c)
    if (going && v != null && (v.cameraRefused || v.cameraStopped)) {
        Note(stringResource(if (v.cameraStopped) R.string.call_camera_stopped else R.string.call_need_camera), c)
    }
    if (going && v?.sharing == true) Note(stringResource(R.string.call_sharing_note, v.peer.name), c)
    if (going && v?.screenProblem != null) Note(when (v.screenProblem) {
        "screen_taken" -> stringResource(R.string.call_screen_taken, v.peer.name)
        "no_screen" -> if (v.mine) stringResource(R.string.call_no_screen, v.peer.name) else stringResource(R.string.call_no_screen_here)
        "network" -> stringResource(R.string.call_error_network)
        else -> stringResource(R.string.call_screen_failed)
    }, c)
}

@Composable
private fun Note(text: String, c: Palette) {
    BasicText(text, Modifier.widthIn(max = 320.dp).padding(bottom = 20.dp), style = TextStyle(color = c.muted, fontSize = 14.sp, textAlign = TextAlign.Center))
}

/** The top row over a shared screen: the way out, and who with how long, between it and the camera's buttons. */
@Composable
private fun SharingHeader(v: CallView, c: Palette, minimise: () -> Unit) {
    Box(Modifier.fillMaxWidth().height(48.dp)) {
        Header(c, showMinimise = true, minimise)
        Column(Modifier.align(Alignment.CenterStart).padding(start = 56.dp, end = 112.dp)) {
            BasicText(v.peer.name, maxLines = 1, overflow = TextOverflow.Ellipsis, style = TextStyle(color = c.text, fontSize = 16.sp, fontWeight = FontWeight.Bold))
            Status(v, c)
        }
    }
}

/** A camera's picture as a small tile, in the camera's shape, [long] by [narrow]. */
@Composable
private fun CameraTile(track: VideoTrack, wide: Boolean, mirror: Boolean, long: Dp, narrow: Dp, modifier: Modifier, onShape: (Boolean) -> Unit) {
    VideoView(track, modifier.size(if (wide) long else narrow, if (wide) narrow else long), mirror = mirror, onTop = true, onShape = onShape)
}

/** What the screen's buttons do: each tells the call service, or leaves the screen. */
class CallActions(
    val answer: () -> Unit,
    val hangUp: () -> Unit,
    val mute: (Boolean) -> Unit,
    val route: (Route) -> Unit,
    val minimise: () -> Unit,
    val close: () -> Unit,
    val callBack: () -> Unit,
    val message: () -> Unit,
    val camera: (Boolean) -> Unit = {},
    val flip: () -> Unit = {},
    /** The screen turned sideways (true) or upright, for a shared screen. */
    val turn: (sideways: Boolean) -> Unit = {},
    val share: () -> Unit = {},
    val stopShare: () -> Unit = {},
)

/** The buttons at the top right: your camera, and front or back while it is on. Ringing a video call, whether answering films. */
@Composable
private fun BoxScope.CameraTools(v: CallView?, filming: Boolean, c: Palette, act: CallActions) {
    if (v == null) return
    val ringingVideo = v.phase == Phase.INCOMING && v.videoCall
    if (!ringingVideo && !(v.phase in setOf(Phase.OUTGOING, Phase.CONNECTING, Phase.ACTIVE) && v.video != null)) return
    val off = v.video == false
    val on = v.camera && !off
    Row(Modifier.align(Alignment.TopEnd).padding(safeArea()).padding(top = 12.dp, end = 14.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        if (filming && on) Tool(Icons.flip, stringResource(R.string.call_flip), false, c, onClick = act.flip)
        Tool(if (on) Icons.camera else Icons.cameraOff, stringResource(R.string.call_camera), on, c, faded = off) { act.camera(!on) }
    }
}

@Composable
private fun Tool(icon: List<String>, label: String, pressed: Boolean, c: Palette, faded: Boolean = false, onClick: () -> Unit) {
    Box(Modifier.size(48.dp).graphicsLayer { alpha = if (faded) .55f else 1f }.clip(CircleShape).background(if (pressed) c.text else c.surface)
        .border(1.dp, if (pressed) c.text else c.border, CircleShape).clickable(role = Role.Button, onClick = onClick)
        .semantics { contentDescription = label; selected = pressed }, contentAlignment = Alignment.Center) {
        Icon(icon, if (pressed) c.bg else c.text, 24.dp)
    }
}

internal fun theirsShape(wide: Boolean) = VideoFeeds.pictures.update { it.copy(theirsWide = wide) }
internal fun mineShape(wide: Boolean) = VideoFeeds.pictures.update { it.copy(mineWide = wide) }

/**
 * One of the cameras' pictures. [onTop]: drawn over the other picture (your own, over theirs). A picture is cropped to fill its room
 * only when it has the room's shape, wide or tall; else it is shown whole. [onShape] hears the picture's shape.
 */
@Composable
internal fun VideoView(track: VideoTrack, modifier: Modifier, mirror: Boolean = false, onTop: Boolean = false, onShape: (Boolean) -> Unit) {
    key(track) {
        var wide by remember { mutableStateOf<Boolean?>(null) }
        // Black round a picture shown whole: what lies over a picture is white, and must stay readable.
        BoxWithConstraints(modifier.background(Color.Black), contentAlignment = Alignment.Center) {
            val whole = wide != null && wide != (maxWidth > maxHeight)
            val scaling = if (whole) RendererCommon.ScalingType.SCALE_ASPECT_FIT else RendererCommon.ScalingType.SCALE_ASPECT_FILL
            // Given the whole room it fills it; left to measure itself it takes the picture's shape inside it.
            Renderer(track, if (whole) Modifier else Modifier.fillMaxSize(), onTop, onFrame = { width, height ->
                val now = width > height
                wide = now
                onShape(now)
            }) {
                it.setMirror(mirror)
                it.setScalingType(scaling)
                it.requestLayout()
            }
        }
    }
}

/**
 * WebRTC's view with [track] drawn on it, under a `key` of the track. [onFrame] hears the picture's size as it is shown (turned),
 * when it changes; [update] sets the view up.
 */
@Composable
internal fun Renderer(track: VideoTrack, modifier: Modifier, onTop: Boolean, onFrame: (width: Int, height: Int) -> Unit, update: (SurfaceViewRenderer) -> Unit) {
    var view by remember { mutableStateOf<SurfaceViewRenderer?>(null) }
    AndroidView(factory = { context ->
        SurfaceViewRenderer(context).also {
            it.init(VideoFeeds.egl.eglBaseContext, object : RendererCommon.RendererEvents {
                override fun onFirstFrameRendered() = Unit
                override fun onFrameResolutionChanged(width: Int, height: Int, rotation: Int) {
                    val turned = rotation % 180 != 0
                    it.post { onFrame(if (turned) height else width, if (turned) width else height) }
                }
            })
            it.setZOrderMediaOverlay(onTop)
            view = it
        }
    }, modifier = modifier, update = update, onRelease = { it.release() })
    val shown = view
    if (shown != null) DisposableEffect(shown) {
        track.addSink(shown)
        // A call that has just ended has let its tracks go already.
        onDispose { try { track.removeSink(shown) } catch (_: IllegalStateException) { } }
    }
}

@Composable
private fun Header(c: Palette, showMinimise: Boolean, minimise: () -> Unit) {
    Box(Modifier.fillMaxWidth().height(48.dp)) {
        if (showMinimise) {
            val label = stringResource(R.string.call_minimise)
            Box(Modifier.align(Alignment.CenterStart).size(48.dp).clip(CircleShape)
                .clickable(role = Role.Button, onClick = minimise).semantics { contentDescription = label }, contentAlignment = Alignment.Center) {
                Icon(Icons.chevronDown, c.text)
            }
        }
    }
}

/** Upright, above the buttons while their screen is shown: turns the screen sideways for it. */
@Composable
private fun TurnButton(c: Palette, onClick: () -> Unit) {
    Row(Modifier.padding(bottom = 16.dp).heightIn(min = 48.dp).clip(CircleShape).background(SideColours.key)
        .clickable(role = Role.Button, onClick = onClick).padding(horizontal = 20.dp), verticalAlignment = Alignment.CenterVertically) {
        Icon(Icons.turn, c.text, 22.dp)
        Spacer(Modifier.width(8.dp))
        BasicText(stringResource(R.string.call_turn_side), style = TextStyle(color = c.text, fontSize = 14.sp))
    }
}

/** The time over the lock screen, as Android's own ringing screen shows it (mockup 23). */
@Composable
private fun Clock(c: Palette) {
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(Unit) { while (true) { delay(1_000); now = System.currentTimeMillis() } }
    val at = Instant.ofEpochMilli(now).atZone(ZoneId.systemDefault())
    Column(horizontalAlignment = Alignment.CenterHorizontally) {
        BasicText(at.format(DateTimeFormatter.ofPattern("HH:mm")), style = TextStyle(color = c.text, fontSize = 64.sp, fontWeight = FontWeight.Medium))
        BasicText(at.format(DateTimeFormatter.ofPattern("EEEE, d MMMM")).replaceFirstChar { it.uppercase() },
            style = TextStyle(color = c.muted, fontSize = 15.sp))
    }
}

/** A handset in a plain circle, where the caller's picture would name them. */
@Composable
private fun Anonymous(c: Palette, short: Boolean) {
    Box(Modifier.size(if (short) 72.dp else 120.dp).clip(CircleShape).background(c.surface).border(1.dp, c.border, CircleShape), contentAlignment = Alignment.Center) {
        Icon(Icons.call, c.muted, 44.dp)
    }
}

/** The other person's picture, as Zalo shows it; their initial until it has come, or when they have none (CallPictures). */
@Composable
internal fun Avatar(name: String, avatar: String?, c: Palette, short: Boolean, size: Dp = if (short) 72.dp else 120.dp) {
    val picture by produceState<ImageBitmap?>(null, avatar) { value = avatar?.let { CallPictures.load(GomApp.origins.origin, it) } }
    Box(Modifier.size(size).clip(CircleShape).background(c.tint), contentAlignment = Alignment.Center) {
        val shown = picture
        if (shown != null) Image(shown, contentDescription = null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
        else BasicText(name.trim().firstOrNull()?.uppercase() ?: "", style = TextStyle(color = c.link, fontSize = if (short) 28.sp else 42.sp, fontWeight = FontWeight.Bold))
    }
}

@Composable
internal fun Status(v: CallView?, c: Palette, narrow: Boolean = false) {
    // [narrow]: the side panel's head, with room for small words only.
    val size = if (narrow) 13.sp else 16.sp
    if (v?.downSince != null && narrow) {
        BasicText(stringResource(R.string.call_reconnecting), style = TextStyle(color = c.muted, fontSize = size))
        return
    }
    if (v?.downSince != null) {
        Row(Modifier.clip(RoundedCornerShape(999.dp)).background(c.warnBg).border(1.dp, c.warnBorder, RoundedCornerShape(999.dp))
            .padding(horizontal = 12.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(Icons.wifiOff, c.warnText, 16.dp)
            Spacer(Modifier.width(8.dp))
            BasicText(stringResource(R.string.call_reconnecting), style = TextStyle(color = c.warnText, fontSize = 14.sp))
        }
        return
    }
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    if (v?.phase == Phase.ACTIVE) LaunchedEffect(v.connectedAt) { while (true) { now = System.currentTimeMillis(); delay(500) } }
    val text = when {
        v == null || v.phase == Phase.INCOMING -> stringResource(if (v?.videoCall == true) R.string.call_incoming_video else R.string.call_incoming_voice)
        v.phase == Phase.ENDED -> endingText(v.ending)
        v.phase == Phase.ACTIVE && v.connectedAt != null -> callLength(maxOf(0, now - v.connectedAt) / 1000)
        v.phase == Phase.CONNECTING -> stringResource(R.string.call_connecting)
        v.ringing -> stringResource(R.string.call_ringing)
        else -> stringResource(R.string.call_calling)
    }
    val problem = v?.ending?.problem == true
    BasicText(text, Modifier.widthIn(max = 320.dp).semantics { if (problem) stateDescription = text },
        style = TextStyle(color = if (problem) c.hang else c.muted, fontSize = size, textAlign = if (narrow) TextAlign.Start else TextAlign.Center))
}

@Composable
private fun endingText(e: Ending?): String = when (e) {
    is Ending.Talked -> stringResource(R.string.call_ended_after, callLength(e.seconds))
    Ending.NoAnswer -> stringResource(R.string.call_no_answer)
    Ending.DeclinedByThem -> stringResource(R.string.call_declined_by_them)
    Ending.Busy -> stringResource(R.string.call_busy)
    Ending.AnsweredElsewhere -> stringResource(R.string.call_answered_elsewhere)
    Ending.Failed -> stringResource(R.string.call_failed)
    Ending.NeedMic -> stringResource(R.string.call_need_mic)
    is Ending.Refused -> stringResource(when (e.error) {
        "cannot_take_calls" -> R.string.call_error_cannot_take_calls
        "in_call" -> R.string.call_error_in_call
        "call_waiting" -> R.string.call_error_call_waiting
        "too_many_calls" -> R.string.call_error_too_many_calls
        "invalid_call", "not_friends" -> R.string.call_error_invalid_call
        "unsupported_version" -> R.string.call_error_unsupported_version
        null -> R.string.call_error_network
        else -> R.string.call_error_other
    })
    Ending.Ended, null -> stringResource(R.string.call_ended)
}

/** The speaker button as both layouts draw it: lit, and for a screen reader [pressed] when it is a switch. */
internal class SpeakerKey(val icon: List<String>, val label: String, val on: Boolean, val pressed: Boolean?, val press: () -> Unit)

/** The speaker, or a choice of where the sound goes when a headset is there too (mockups 25, 26). */
@Composable
internal fun speakerKey(routes: Routes, act: CallActions, onChooseRoute: (Boolean) -> Unit): SpeakerKey {
    val current = routes.current
    val onSpeaker = current?.kind == RouteKind.SPEAKER
    val speaker = stringResource(R.string.call_speaker)
    return if (routes.choice) SpeakerKey(routeIcon(current?.kind), current?.takeIf { it.kind == RouteKind.BLUETOOTH }?.name ?: speaker,
        current?.kind != RouteKind.EARPIECE, null) { onChooseRoute(true) }
    else SpeakerKey(Icons.speaker, speaker, onSpeaker, onSpeaker) { routes.toggle?.let(act.route) }
}

private enum class Look { PLAIN, PRESSED, HANG, ANSWER }

@Composable
private fun RoundButton(icon: List<String>, label: String, look: Look, c: Palette, modifier: Modifier = Modifier, pressed: Boolean? = null,
    pulse: Boolean = false, faded: Boolean = false, onClick: () -> Unit) {
    val big = look == Look.HANG || look == Look.ANSWER
    val (fill, ink) = when (look) {
        Look.HANG -> c.hang to Color.White
        Look.ANSWER -> c.btn to Color.White
        Look.PRESSED -> c.text to c.bg
        Look.PLAIN -> c.surface to c.text
    }
    Box(modifier, contentAlignment = Alignment.TopCenter) {
    // Ringing, a soft ring grows out of Answer and fades, again and again; drawn outside the button, which clips its own press.
    if (pulse) {
        val beat = rememberInfiniteTransition(label = "answer")
        val t by beat.animateFloat(0f, 1f, infiniteRepeatable(tween(1400, easing = LinearEasing), RepeatMode.Restart), label = "ring")
        Box(Modifier.size(72.dp).graphicsLayer { scaleX = 1f + .45f * t; scaleY = 1f + .45f * t; alpha = .45f * (1f - t) }.clip(CircleShape).background(fill))
    }
    Column(Modifier.widthIn(min = 76.dp).graphicsLayer { alpha = if (faded) .55f else 1f }.clip(RoundedCornerShape(12.dp)).clickable(role = Role.Button, onClick = onClick)
        .semantics { if (pressed != null) selected = pressed }, horizontalAlignment = Alignment.CenterHorizontally) {
        // Every button takes the big one's height, so the labels under a row line up (as in the mockups).
        Box(Modifier.size(72.dp), contentAlignment = Alignment.Center) {
            Box(Modifier.size(if (big) 72.dp else 64.dp).clip(CircleShape).background(fill)
                .then(if (look == Look.PLAIN) Modifier.border(1.dp, c.border, CircleShape) else Modifier), contentAlignment = Alignment.Center) {
                Icon(icon, ink, if (big) 32.dp else 28.dp, rotate = look == Look.HANG)
            }
        }
        Spacer(Modifier.height(8.dp))
        BasicText(label, style = TextStyle(color = c.text, fontSize = 13.sp, textAlign = TextAlign.Center))
    }
    }
}

@Composable
private fun Controls(v: CallView?, routes: Routes, c: Palette, act: CallActions, onChooseRoute: (Boolean) -> Unit) {
    // Ringing: decline and answer a thumb's reach apart, about a third in from each side (H, from Zalo's screen); otherwise one even row.
    val apart = v == null || v.phase == Phase.INCOMING
    Row(Modifier.fillMaxWidth().padding(bottom = 12.dp),
        horizontalArrangement = if (apart) Arrangement.spacedBy(72.dp, Alignment.CenterHorizontally) else Arrangement.SpaceEvenly, verticalAlignment = Alignment.Top) {
        when {
            v == null || v.phase == Phase.INCOMING -> {
                RoundButton(Icons.call, stringResource(R.string.call_decline), Look.HANG, c, onClick = act.hangUp)
                RoundButton(if (v?.videoCall == true) Icons.camera else Icons.call, stringResource(R.string.call_answer), Look.ANSWER, c, pulse = true, onClick = act.answer)
            }
            v.phase == Phase.ENDED && v.ending?.problem == true ->
                RoundButton(Icons.close, stringResource(R.string.call_close), Look.PLAIN, c, onClick = act.close)
            v.phase == Phase.ENDED -> if (v.mine || v.ending is Ending.Talked) {
                RoundButton(Icons.call, stringResource(R.string.call_back), Look.ANSWER, c, onClick = act.callBack)
                RoundButton(Icons.chat, stringResource(R.string.call_message), Look.PLAIN, c, onClick = act.message)
            }
            else -> {
                // Four to a row: each takes a quarter, so that on a narrow phone none is squeezed out.
                val quarter = Modifier.weight(1f)
                val speaker = speakerKey(routes, act, onChooseRoute)
                RoundButton(speaker.icon, speaker.label, if (speaker.on) Look.PRESSED else Look.PLAIN, c, quarter, pressed = speaker.pressed, onClick = speaker.press)
                // Your screen: greyed where it cannot be shared now, and a tap then says why.
                RoundButton(if (v.sharing) Icons.screenStop else Icons.screenShare, stringResource(if (v.sharing) R.string.call_stop else R.string.call_share),
                    if (v.sharing) Look.PRESSED else Look.PLAIN, c, quarter, faded = !v.sharing && !v.shareable) { if (v.sharing) act.stopShare() else act.share() }
                RoundButton(if (v.muted) Icons.micOff else Icons.mic, stringResource(R.string.call_mute), if (v.muted) Look.PRESSED else Look.PLAIN, c, quarter,
                    pressed = v.muted) { act.mute(!v.muted) }
                RoundButton(Icons.call, stringResource(R.string.call_end), Look.HANG, c, quarter, onClick = act.hangUp)
            }
        }
    }
}

/** "Listen with": the phone, the speaker, a headset (mockup 26). */
@Composable
private fun RouteSheet(routes: Routes, c: Palette, dark: Boolean, onPick: (Route) -> Unit, onDismiss: () -> Unit) {
    Box(Modifier.fillMaxSize().background(Color.Black.copy(alpha = if (dark) 0.55f else 0.4f)).clickable(onClick = onDismiss)) {
        Column(Modifier.align(Alignment.BottomCenter).fillMaxWidth().clip(RoundedCornerShape(topStart = 20.dp, topEnd = 20.dp))
            .background(c.surface).clickable(enabled = false) {}.padding(safeArea()).padding(20.dp)) {
            Box(Modifier.align(Alignment.CenterHorizontally).size(36.dp, 4.dp).clip(CircleShape).background(c.border))
            Spacer(Modifier.height(16.dp))
            BasicText(stringResource(R.string.call_listen_with), style = TextStyle(color = c.text, fontSize = 16.sp, fontWeight = FontWeight.Bold))
            Spacer(Modifier.height(8.dp))
            for (r in routes.list.filter { it.kind != RouteKind.OTHER }) {
                val on = r.id == routes.current?.id
                Row(Modifier.fillMaxWidth().height(56.dp).clip(RoundedCornerShape(12.dp)).clickable(role = Role.RadioButton) { onPick(r) }
                    .semantics { selected = on }, verticalAlignment = Alignment.CenterVertically) {
                    Icon(routeIcon(r.kind), c.text)
                    Spacer(Modifier.width(16.dp))
                    BasicText(when (r.kind) {
                        RouteKind.EARPIECE -> stringResource(R.string.call_route_phone)
                        RouteKind.SPEAKER -> stringResource(R.string.call_speaker)
                        RouteKind.HEADSET -> stringResource(R.string.call_route_headset)
                        else -> r.name
                    }, Modifier.weight(1f), style = TextStyle(color = c.text, fontSize = 16.sp, fontWeight = if (on) FontWeight.Bold else FontWeight.Normal))
                    if (on) Icon(Icons.check, c.btn)
                }
            }
        }
    }
}
