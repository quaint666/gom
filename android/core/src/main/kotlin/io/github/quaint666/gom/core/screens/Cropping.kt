package io.github.quaint666.gom.core.screens

import android.content.ContentResolver
import android.graphics.Bitmap
import android.graphics.ImageDecoder
import android.net.Uri
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathFillType
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.scrollBy
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.core.net.toUri
import io.github.quaint666.gom.core.Crop
import io.github.quaint666.gom.core.CropShape
import io.github.quaint666.gom.core.CropView
import io.github.quaint666.gom.core.isMoving
import io.github.quaint666.gom.shared.Colours
import java.io.IOException
import kotlin.math.max
import kotlin.math.roundToInt
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** The longest side a photo is decoded at to be placed: the server cuts the original, so this is only what is looked at. */
private const val LOOKED_AT = 2048
private const val ZOOM_STEP = 1.25f
private const val HEAD_BYTES = 32

private class Chosen(val bitmap: Bitmap?, val moving: Boolean)

private fun read(resolver: ContentResolver, uri: Uri): Chosen {
    return try {
        val head = resolver.openInputStream(uri)?.use { stream ->
            val bytes = ByteArray(HEAD_BYTES)
            var held = 0
            while (held < bytes.size) {
                val got = stream.read(bytes, held, bytes.size - held)
                if (got < 0) break
                held += got
            }
            bytes.copyOf(held)
        }
        // Upright, as the server turns it before it cuts.
        val bitmap = ImageDecoder.decodeBitmap(ImageDecoder.createSource(resolver, uri)) { decoder, info, _ ->
            decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
            decoder.setTargetSampleSize(max(1, max(info.size.width, info.size.height) / LOOKED_AT))
        }
        Chosen(bitmap, head != null && isMoving(head))
    } catch (_: IOException) {
        Chosen(null, false)
    } catch (_: SecurityException) {
        Chosen(null, false)
    }
}

/**
 * Answers what to do with a photo just picked: it is shown with a window to place, and [send] gets it with the part chosen. It
 * gets null instead of a part, and the server takes the middle, for a moving picture and one this phone cannot show. With no
 * [ratio] (the server has not said its shape) it is sent at once. A cover cannot move.
 */
@Composable
internal fun rememberCropping(ratio: Float?, cover: Boolean = false, send: (Uri, Crop?) -> Unit): (Uri) -> Unit {
    var picked by rememberSaveable { mutableStateOf<String?>(null) }
    val to by rememberUpdatedState(send)
    val resolver = LocalContext.current.applicationContext.contentResolver
    val at = picked
    if (at != null && ratio != null) {
        val uri = remember(at) { at.toUri() }
        val chosen by produceState<Chosen?>(null, at) { value = withContext(Dispatchers.IO) { read(resolver, uri) } }
        chosen?.let { photo ->
            val bitmap = photo.bitmap
            if (bitmap == null) {
                picked = null
                to(uri, null)
            } else {
                Dialog({ picked = null }, DialogProperties(usePlatformDefaultWidth = false)) {
                    CropPage(bitmap, ratio, photo.moving, cover, save = { picked = null; to(uri, it) }, cancel = { picked = null })
                }
            }
        }
    }
    return { uri -> if (ratio == null) to(uri, null) else picked = uri.toString() }
}

/** The photo under its window (a round one for a picture, a strip for a cover), dragged and made bigger. */
@Composable
internal fun CropPage(bitmap: Bitmap, ratio: Float, moving: Boolean, cover: Boolean, save: (Crop?) -> Unit, cancel: () -> Unit) {
    val words = LocalWords.current
    val look = LocalLook.current
    var width by remember { mutableIntStateOf(0) }
    // Kept as parts of the window, so that a turned screen shows the same part.
    var zoom by rememberSaveable { mutableFloatStateOf(1f) }
    var across by rememberSaveable { mutableFloatStateOf(0f) }
    var down by rememberSaveable { mutableFloatStateOf(0f) }
    fun shape(): CropShape? = if (width > 0) CropShape(bitmap.width.toFloat(), bitmap.height.toFloat(), width.toFloat(), ratio) else null
    fun now() = CropView(zoom, across * width, down * width)
    fun take(next: CropView) {
        zoom = next.zoom
        across = next.dx / width
        down = next.dy / width
    }
    fun change(scale: Float, x: Float, y: Float): Boolean {
        val shape = shape()
        if (shape == null || moving) return false
        val bigger = shape.zoomTo(now(), zoom * scale)
        take(shape.hold(CropView(bigger.zoom, bigger.dx + x, bigger.dy + y)))
        return true
    }
    Column(
        Modifier.fillMaxSize().background(look.colour(look.pair.bg)).verticalScroll(rememberScrollState()).padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp, Alignment.CenterVertically),
    ) {
        Title(if (cover) words.crop.coverTitle else words.crop.title)
        val shade = look.colour(Colours.scrim)
        val image = remember(bitmap) { bitmap.asImageBitmap() }
        Canvas(
            Modifier.fillMaxWidth().aspectRatio(ratio).clipToBounds().onSizeChanged { width = it.width }
                .pointerInput(moving) { detectTransformGestures { _, pan, scale, _ -> change(scale, pan.x, pan.y) } }
                .semantics {
                    contentDescription = words.settings.picturePreview
                    // TalkBack's scrolling moves the photo.
                    scrollBy { x, y -> change(1f, -x, -y) }
                },
        ) {
            val shape = shape() ?: return@Canvas
            val view = if (moving) CropView() else now()
            val k = shape.scale(view.zoom)
            val wide = bitmap.width * k
            val high = bitmap.height * k
            drawImage(image, dstOffset = IntOffset(((size.width - wide) / 2 + view.dx).roundToInt(), ((size.height - high) / 2 + view.dy).roundToInt()),
                dstSize = IntSize(wide.roundToInt(), high.roundToInt()))
            if (!cover) {
                val outside = Path().apply {
                    fillType = PathFillType.EvenOdd
                    addRect(Rect(Offset.Zero, size))
                    addOval(Rect(Offset.Zero, size))
                }
                drawPath(outside, shade)
            }
        }
        Hint(if (moving) words.crop.moving else words.crop.hint, centred = true)
        if (!moving) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.Center) {
                SmallButton(words.chat.zoomOut) { change(1 / ZOOM_STEP, 0f, 0f) }
                SmallButton(words.chat.zoomIn, Modifier.padding(start = 24.dp)) { change(ZOOM_STEP, 0f, 0f) }
            }
        }
        Button(words.settings.savePicture) { save(if (moving) null else shape()?.cropOf(now())) }
        Button(words.common.cancel, secondary = true, act = cancel)
    }
}
