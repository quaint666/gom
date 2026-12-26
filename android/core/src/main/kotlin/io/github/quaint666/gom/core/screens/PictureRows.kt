package io.github.quaint666.gom.core.screens

import android.graphics.Bitmap
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import io.github.quaint666.gom.core.AttachmentPictures
import io.github.quaint666.gom.core.thread.Attached
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

private val ALONE = 224.dp
private val TILE = 110.dp
private val GAP = 4.dp

/** Whether this one is drawn as a picture: the others are said in words. */
internal fun Attached.drawn(): Boolean = kind == "image" && !removed && !shut && id != null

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
        Tile(one, 1, 1, pictures, view, hold, Modifier.size(ALONE, ALONE / shape))
        return
    }
    Column(verticalArrangement = Arrangement.spacedBy(GAP)) {
        shown.withIndex().chunked(2).forEach { line ->
            Row(horizontalArrangement = Arrangement.spacedBy(GAP)) {
                for ((index, picture) in line) Tile(picture, index + 1, shown.size, pictures, view, hold, Modifier.size(TILE))
            }
        }
    }
}

@Composable
private fun Tile(picture: Attached, number: Int, of: Int, pictures: AttachmentPictures, view: (String) -> Unit, hold: () -> Unit,
    modifier: Modifier) {
    val words = LocalWords.current
    val look = LocalLook.current
    val id = picture.id ?: return
    val bitmap = loaded(pictures, id, small = true)
    Box(modifier.clip(RoundedCornerShape(10.dp)).background(look.colour(look.pair.tint))
        .combinedClickable(role = Role.Button, onLongClick = hold) { view(id) }
        .semantics { contentDescription = words.chat.viewPicture(number, of) }) {
        if (bitmap != null) Image(bitmap.asImageBitmap(), null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
    }
}
