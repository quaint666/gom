package io.github.quaint666.gom.core.screens

import android.animation.ValueAnimator
import android.graphics.Bitmap
import android.graphics.drawable.Drawable
import android.widget.ImageView
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import io.github.quaint666.gom.core.AttachmentPictures
import io.github.quaint666.gom.core.stickers.decodeSticker
import io.github.quaint666.gom.core.stickers.play
import io.github.quaint666.gom.core.thread.Attached
import io.github.quaint666.gom.shared.Colours
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** The most a picture by itself may take, and each of several. */
private val ALONE_WIDE = 280.dp
private val ALONE_TALL = 360.dp
private val TILE = 140.dp
private val GAP = 4.dp
/** How many of a message's pictures are shown; the rest are behind the last one. */
private const val SHOWN = 4

/** Whether this one is drawn as a picture, a video by its still one: the others are said in words. */
internal fun Attached.drawn(): Boolean = (kind == "image" || kind == "video") && !removed && !shut && id != null

/** How long a video plays, as a player says it; nothing when it is not known. */
internal fun playLength(ms: Long?): String = if (ms == null || ms <= 0) "" else timeOf(((ms + 500) / 1000).toInt())

/** Pictures brought ahead of their opening, two at a time, so that what is being looked at is not kept waiting. */
private val AHEAD = Dispatchers.IO.limitedParallelism(2)

/** A picture of a message once it is here; null until then. */
@Composable
internal fun loaded(pictures: AttachmentPictures, id: String, small: Boolean): Bitmap? {
    val bitmap by produceState(pictures.held(id, small), id, small) {
        if (value == null) value = withContext(Dispatchers.IO) { pictures.load(id, small) }
    }
    return bitmap
}

/**
 * The pictures of one message. Each has its place before it is here, shaped by the size the server says, so that nothing moves when
 * it comes (MED-15). A tap opens the viewer at it; a finger held is the message's, as elsewhere on it.
 */
@Composable
internal fun PictureGrid(shown: List<Attached>, pictures: AttachmentPictures, view: (String) -> Unit, hold: () -> Unit) {
    if (shown.size == 1) {
        val one = shown.first()
        // No taller than twice the width, nor flatter than half of it.
        val shape = if (one.width != null && one.height != null && one.width > 0 && one.height > 0) {
            (one.width.toFloat() / one.height).coerceIn(0.5f, 2f)
        } else 1f
        val wide = minOf(ALONE_WIDE, ALONE_TALL * shape)
        Tile(one, 1, 1, pictures, view, hold, Modifier.width(wide).aspectRatio(shape))
        return
    }
    Column(verticalArrangement = Arrangement.spacedBy(GAP)) {
        // Four, the fourth saying how many more there are; the viewer reaches them all (MED-43).
        shown.take(SHOWN).withIndex().chunked(2).forEach { line ->
            Row(horizontalArrangement = Arrangement.spacedBy(GAP)) {
                // On a narrow phone the two share what there is, and stay square.
                for ((index, picture) in line) Tile(picture, index + 1, shown.size, pictures, view, hold,
                    Modifier.weight(1f, fill = false).width(TILE).aspectRatio(1f),
                    more = if (index == SHOWN - 1) shown.size - SHOWN else 0)
            }
        }
    }
}

@Composable
private fun Tile(picture: Attached, number: Int, of: Int, pictures: AttachmentPictures, view: (String) -> Unit, hold: () -> Unit,
    modifier: Modifier, more: Int = 0) {
    val words = LocalWords.current
    val look = LocalLook.current
    val id = picture.id ?: return
    val video = picture.kind == "video"
    // A sealed video its sender made no still of has none: asking would fetch the whole film.
    val bitmap = if (video && picture.sealed != null && picture.sealed.t == null) null else loaded(pictures, id, small = true)
    if (!video) LaunchedEffect(id) { withContext(AHEAD) { pictures.warm(id) } }
    val length = playLength(picture.durationMs)
    val said = if (video) words.chat.videoLabel(picture.name.orEmpty(), length) else words.chat.viewPicture(number, of)
    Box(modifier.clip(RoundedCornerShape(10.dp)).background(look.colour(look.pair.tint))
        .combinedClickable(role = Role.Button, onLongClick = hold) { view(id) }
        .semantics { contentDescription = said }) {
        if (bitmap != null) Image(bitmap.asImageBitmap(), null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
        if (video) {
            Box(Modifier.align(Alignment.Center).size(48.dp).clip(CircleShape).background(Color.Black.copy(alpha = 0.5f)),
                contentAlignment = Alignment.Center) { Icon(Color.White, PLAY) }
            if (length.isNotEmpty()) BasicText(length, Modifier.align(Alignment.BottomEnd).padding(4.dp).clip(RoundedCornerShape(6.dp))
                .background(Color.Black.copy(alpha = 0.6f)).padding(horizontal = 6.dp, vertical = 1.dp).clearAndSetSemantics {},
                style = style(Colours.onBtn, 12))
        }
        if (picture.animated && more == 0) Playing(id, pictures)
        if (more > 0) Box(Modifier.fillMaxSize().background(Color.Black.copy(alpha = 0.55f)), contentAlignment = Alignment.Center) {
            BasicText("+$more", style = style(Colours.onBtn, 26, FontWeight.Bold))
        }
    }
}

/**
 * A moving picture plays over its still one, with a button that pauses it; with Android's animations off it starts still (MED-8,
 * MED-42). The whole picture is asked for only once it is to move.
 */
@Composable
private fun BoxScope.Playing(id: String, pictures: AttachmentPictures) {
    val words = LocalWords.current
    var on by rememberSaveable(id) { mutableStateOf(ValueAnimator.areAnimatorsEnabled()) }
    if (on) Moving(id, pictures, ImageView.ScaleType.CENTER_CROP, Modifier.fillMaxSize())
    val said = if (on) words.chat.pauseMoving else words.chat.playMoving
    Box(Modifier.align(Alignment.BottomStart).size(48.dp).clickable(role = Role.Button) { on = !on }
        .semantics { contentDescription = said }, contentAlignment = Alignment.Center) {
        Row(Modifier.clip(RoundedCornerShape(12.dp)).background(Color.Black.copy(alpha = 0.6f)).padding(horizontal = 6.dp, vertical = 2.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(2.dp)) {
            if (on) Icon(Color.White, "M9 6v12", "M15 6v12", size = 14.dp) else Icon(Color.White, "M8 5l11 7-11 7z", size = 14.dp)
            BasicText("GIF", Modifier.clearAndSetSemantics {}, style = style(Colours.onBtn, 11, FontWeight.Bold))
        }
    }
}

/** The moving picture itself, once its bytes are here; nothing until then. */
@Composable
internal fun Moving(id: String, pictures: AttachmentPictures, scale: ImageView.ScaleType, modifier: Modifier) {
    val drawable by produceState<Drawable?>(null, id) { value = withContext(Dispatchers.IO) { pictures.moving(id)?.let(::decodeSticker) } }
    drawable?.let { moving ->
        AndroidView({ ImageView(it) }, modifier.clearAndSetSemantics {}, update = { view ->
            view.scaleType = scale
            view.setImageDrawable(moving)
            play(moving, animate = true)
        })
    }
}
