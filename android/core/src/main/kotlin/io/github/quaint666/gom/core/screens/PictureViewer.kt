package io.github.quaint666.gom.core.screens

import android.content.res.Configuration
import android.animation.ValueAnimator
import android.widget.ImageView
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.calculatePan
import androidx.compose.foundation.gestures.calculateZoom
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import io.github.quaint666.gom.core.AttachmentPictures
import io.github.quaint666.gom.core.thread.Attached
import io.github.quaint666.gom.core.thread.ThreadMessage
import io.github.quaint666.gom.core.thread.clock
import io.github.quaint666.gom.core.thread.dayLabel
import io.github.quaint666.gom.shared.Colours
import java.time.ZoneId
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** A picture of the conversation, with the message it came in. */
class Viewed(val picture: Attached, val message: ThreadMessage) {
    val id: String get() = picture.id.orEmpty()
}

/** The pictures and videos of [messages], oldest first and each message's in the sender's order. */
fun viewable(messages: List<ThreadMessage>): List<Viewed> =
    messages.filterNot { it.deleted }.flatMap { message -> message.attachments.filter { it.drawn() }.map { Viewed(it, message) } }

private val WHITE = Colours.onBtn
private const val MOST_ZOOM = 4f
private const val ZOOM_STEP = 1.5f
private val CLOSE = arrayOf("M6 6l12 12M18 6L6 18")
private val FORWARD = arrayOf("M14 8l5 4-5 4", "M19 12h-9a5 5 0 0 0-5 5v2")
private val SAVE = arrayOf("M12 4v11M7 11l5 5 5-5", "M5 20h14")
private val GO_TO = arrayOf("M10 8L5 12l5 4", "M5 12h9a5 5 0 0 1 5 5v2")
private val EARLIER = arrayOf("M15 5l-7 7 7 7")
private val LATER = arrayOf("M9 5l7 7-7 7")
private val IN = arrayOf("M12 5v14M5 12h14")
private val OUT = arrayOf("M5 12h14")

/**
 * The pictures shown large over everything (MED-19, MED-23): a swipe steps through them, older to the left (MED-38), with one zoom
 * up to four times; a zoomed picture is not swiped on. A video plays in its place, over the whole screen when the phone is on its
 * side (MED-37). [at] is the one shown, [moved] tells of another; [name] is who sent it.
 */
@Composable
internal fun PictureViewer(shown: List<Viewed>, at: String, moved: (String) -> Unit, pictures: AttachmentPictures,
    name: (ThreadMessage) -> String, goTo: (ThreadMessage) -> Unit, close: () -> Unit, forward: ((Viewed) -> Unit)? = null) {
    val words = LocalWords.current
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val list by rememberUpdatedState(shown)
    val pager = rememberPagerState(initialPage = shown.indexOfFirst { it.id == at }.coerceAtLeast(0)) { list.size }
    var zoom by remember { mutableFloatStateOf(1f) }
    var shift by remember { mutableStateOf(Offset.Zero) }
    var note by remember { mutableStateOf<String?>(null) }
    fun zoomTo(next: Float) {
        zoom = next.coerceIn(1f, MOST_ZOOM)
        if (zoom == 1f) shift = Offset.Zero
    }
    LaunchedEffect(pager) {
        snapshotFlow { list.getOrNull(pager.settledPage)?.id }.collect { id ->
            if (id != null) moved(id)
            note = null
        }
    }
    LaunchedEffect(pager.settledPage) { zoomTo(1f) }
    BackHandler(onBack = close)
    val index = pager.currentPage.coerceIn(0, shown.lastIndex)
    val current = shown[index]
    val video = current.picture.kind == "video"
    // A video on a phone held sideways is given the height the rows below would take.
    val wide = video && LocalConfiguration.current.orientation == Configuration.ORIENTATION_LANDSCAPE

    // Black in every look, and nothing under it is touched.
    Column(Modifier.fillMaxSize().background(Color.Black).pointerInput(Unit) { detectTapGestures {} }.safeDrawingPadding()
        .semantics { contentDescription = words.chat.viewer }) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            BasicText("${index + 1} / ${shown.size}", Modifier.padding(start = 12.dp), style = style(WHITE, 14))
            Spacer(Modifier.weight(1f))
            Act(words.chat.save, SAVE) {
                scope.launch {
                    val name = current.picture.name ?: "gom"
                    val saved = withContext(Dispatchers.IO) {
                        // A video goes to the phone as it arrives, never all of it in memory (MED-32).
                        if (video) pictures.stream(current.id, play = false) { type, bytes ->
                            saveCopy(context, name, type) { bytes.copyTo(it) }
                        } else pictures.fetch(current.id)?.let { savePicture(context, name, it) } == true
                    }
                    note = when {
                        !saved -> words.errors.other
                        video -> words.settings.saved
                        else -> words.settings.pictureSaved
                    }
                }
            }
            if (current.message.state == null) forward?.let { pass -> Act(words.chat.forwardPicture, FORWARD) { pass(current) } }
            if (current.message.state == null) Act(words.chat.goToMessage, GO_TO) { goTo(current.message) }
            Act(words.common.close, CLOSE, act = close)
        }
        Box(Modifier.weight(1f).fillMaxWidth()) {
            HorizontalPager(pager, Modifier.fillMaxSize(), userScrollEnabled = zoom == 1f, key = { list[it].id }) { page ->
                val viewed = list[page]
                if (viewed.picture.kind == "video") {
                    VideoPage(viewed.picture, pictures, active = page == pager.settledPage)
                    return@HorizontalPager
                }
                // The small one stands in until the whole one is here.
                val bitmap = loaded(pictures, viewed.id, small = false) ?: pictures.held(viewed.id, small = true)
                val chosen = page == pager.currentPage
                Box(Modifier.fillMaxSize().pointerInput(viewed.id) {
                    awaitEachGesture {
                        awaitFirstDown(requireUnconsumed = false)
                        do {
                            val event = awaitPointerEvent()
                            // One finger on a picture that is not zoomed is the pager's, to step with.
                            if (event.changes.size > 1 || zoom > 1f) {
                                zoomTo(zoom * event.calculateZoom())
                                val x = size.width * (zoom - 1) / 2
                                val y = size.height * (zoom - 1) / 2
                                val next = shift + event.calculatePan()
                                shift = Offset(next.x.coerceIn(-x, x), next.y.coerceIn(-y, y))
                                event.changes.forEach { it.consume() }
                            }
                        } while (event.changes.any { it.pressed })
                    }
                }, contentAlignment = Alignment.Center) {
                    val zoomed = Modifier.fillMaxSize().graphicsLayer {
                        if (chosen) {
                            scaleX = zoom
                            scaleY = zoom
                            translationX = shift.x
                            translationY = shift.y
                        }
                    }
                    if (bitmap == null) BasicText(words.chat.opening, style = style(WHITE, 14))
                    else Image(bitmap.asImageBitmap(), viewed.picture.name, zoomed, contentScale = ContentScale.Fit)
                    // A moving one plays over its still, unless Android's animations are off (MED-42).
                    if (viewed.picture.animated && ValueAnimator.areAnimatorsEnabled()) {
                        Moving(viewed.id, pictures, ImageView.ScaleType.FIT_CENTER, zoomed)
                    }
                }
            }
        }
        if (wide) {
            note?.let { BasicText(it, Modifier.fillMaxWidth(), style = style(WHITE, 14, align = TextAlign.Center)) }
            return@Column
        }
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.Center) {
            Act(words.chat.previousPicture, EARLIER, enabled = index > 0) { scope.launch { pager.animateScrollToPage(index - 1) } }
            if (!video) {
                Act(words.chat.zoomOut, OUT, enabled = zoom > 1f) { zoomTo(zoom / ZOOM_STEP) }
                Act(words.chat.zoomIn, IN, enabled = zoom < MOST_ZOOM) { zoomTo(zoom * ZOOM_STEP) }
            }
            Act(words.chat.nextPicture, LATER, enabled = index < shown.lastIndex) { scope.launch { pager.animateScrollToPage(index + 1) } }
        }
        val zone = ZoneId.systemDefault()
        val sent = current.message.createdAt
        Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp)) {
            BasicText(name(current.message), style = style(WHITE, 15))
            BasicText("${clock(sent, zone)} ${dayLabel(sent, System.currentTimeMillis(), zone, words)}", style = style(WHITE, 13))
            if (current.message.body.isNotEmpty()) BasicText(current.message.body, style = style(WHITE, 14), maxLines = 4)
            note?.let { BasicText(it, style = style(WHITE, 14, align = TextAlign.Center)) }
        }
    }
}

@Composable
private fun Act(label: String, icon: Array<String>, enabled: Boolean = true, act: () -> Unit) {
    Box(Modifier.size(48.dp).alpha(if (enabled) 1f else 0.4f).clip(CircleShape).clickable(enabled = enabled, role = Role.Button, onClick = act)
        .semantics { contentDescription = label }, contentAlignment = Alignment.Center) { Icon(Color.White, *icon) }
}
