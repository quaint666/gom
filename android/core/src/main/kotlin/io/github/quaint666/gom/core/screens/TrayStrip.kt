package io.github.quaint666.gom.core.screens

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.ImageDecoder
import android.net.Uri
import android.provider.OpenableColumns
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.progressBarRangeInfo
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import io.github.quaint666.gom.core.number
import io.github.quaint666.gom.core.send.Tray
import io.github.quaint666.gom.core.send.TrayItem
import io.github.quaint666.gom.core.send.Upload
import io.github.quaint666.gom.core.video.isVideo
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.IOException
import java.io.InputStream
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

// The pictures and files chosen for the next message: picked with Android's own pickers, waiting above the field as they go up
// (MED-22, MED-31, MED-33).

private val PLUS = arrayOf("M12 5v14M5 12h14")
private val CROSS = arrayOf("M6 6l12 12M18 6L6 18")
private val TILE = 72.dp
private const val PREVIEW_PX = 256
/** Kinds the server does not read, which are drawn again here as a JPEG (MED-27). */
private val REDRAWN = setOf("image/heic", "image/heif", "image/avif", "image/tiff")
private const val JPEG_QUALITY = 90

/** What the field needs of the tray. */
class Attach(val items: List<TrayItem>, val pick: () -> Unit,
    /** Pictures that were pasted, dropped or given by the keyboard (MED-22). */
    val given: (List<Uri>) -> Unit = {}, val strip: @Composable () -> Unit)

/** [owner]'s tray of [chat], as it changes. */
@Composable
internal fun rememberTray(tray: Tray, owner: String, chat: String): List<TrayItem> {
    var items by remember(owner, chat) { mutableStateOf(emptyList<TrayItem>()) }
    val scope = rememberCoroutineScope()
    DisposableEffect(tray, owner, chat) {
        // Read again on the screen's own thread, so that an older list never lands after a newer one.
        val listening = tray.listen { scope.launch { items = tray.items(owner, chat) } }
        scope.launch {
            items = withContext(Dispatchers.IO) {
                tray.wake()
                tray.items(owner, chat)
            }
        }
        onDispose { listening.close() }
    }
    return items
}

/**
 * Opens the photo picker, which asks for no permission: the app is given only what is chosen. [videos] offers them beside the
 * pictures.
 */
@Composable
internal fun rememberPicturePicker(videos: Boolean = false, picked: (List<Uri>) -> Unit): () -> Unit {
    val given by rememberUpdatedState(picked)
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.PickMultipleVisualMedia()) { if (it.isNotEmpty()) given(it) }
    val wanted = if (videos) ActivityResultContracts.PickVisualMedia.ImageAndVideo else ActivityResultContracts.PickVisualMedia.ImageOnly
    return { picker.launch(PickVisualMediaRequest(wanted)) }
}

/** Opens Android's file picker, which likewise gives the app only what is chosen. */
@Composable
internal fun rememberFilePicker(picked: (List<Uri>) -> Unit): () -> Unit {
    val given by rememberUpdatedState(picked)
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { if (it.isNotEmpty()) given(it) }
    return { picker.launch(arrayOf("*/*")) }
}

/** The most bytes a picture, video or file of [type] may have, from the server's limits; 0 sets no limit. */
internal fun mostBytes(limits: Map<String, Any>, type: String): Long = limits.number(when (type.substringBefore('/')) {
    "image" -> "imageBytes"
    "video" -> "videoBytes"
    else -> "fileBytes"
}).toLong()

/**
 * Copies what was picked into the tray, while the app may still read it. [most] gives the limit in bytes of one of a type.
 * Blocks: never on the main thread.
 */
internal fun Tray.addPicked(context: Context, owner: String, chat: String, uris: List<Uri>, most: (String) -> Long, unnamed: String) {
    val resolver = context.contentResolver
    for (uri in uris) {
        var name = unnamed
        try {
            resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { row ->
                if (row.moveToFirst() && !row.isNull(0)) name = row.getString(0)
            }
            val type = resolver.getType(uri).orEmpty()
            addOne(context, owner, chat, uri, name, type, most(type))
        } catch (_: IOException) {
            fail(owner, chat, name, "invalid_image")
        } catch (_: SecurityException) {
            fail(owner, chat, name, "invalid_image")
        }
    }
}

/**
 * Copies one into the tray, of a known name and type: at most [most] bytes of it, 0 setting no limit. A picture the server does
 * not read is drawn again first; a video is made ready as it is sent up (MED-9). Blocks: never on the main thread.
 */
internal fun Tray.addOne(context: Context, owner: String, chat: String, uri: Uri, name: String, type: String, most: Long) {
    try {
        val redrawn = if (type !in REDRAWN) null else try {
            asJpeg(context, uri)
        } catch (e: IOException) {
            // A TIFF this phone cannot read goes as a file (MED-27); the others cannot be sent.
            if (type != "image/tiff") throw e else null
        }
        val source: InputStream = if (redrawn != null) ByteArrayInputStream(redrawn) else
            context.contentResolver.openInputStream(uri) ?: throw IOException("not opened")
        val kept = if (redrawn != null) name.substringBeforeLast('.') + ".jpg" else name
        // Source code is called video/mp2t by some phones: without a transport stream's first byte it is no video.
        val video = isVideo(type, name) &&
            (type != "video/mp2t" || context.contentResolver.openInputStream(uri)?.use { it.read() } == 0x47)
        source.use { add(owner, chat, kept, most, it, isVideo = video) }
    } catch (_: IOException) {
        fail(owner, chat, name, "invalid_image")
    } catch (_: SecurityException) {
        fail(owner, chat, name, "invalid_image")
    }
}

/** Drawn again from its pixels, turned upright, with nothing the original says about itself (SEC-5). */
private fun asJpeg(context: Context, uri: Uri): ByteArray {
    val bitmap = ImageDecoder.decodeBitmap(ImageDecoder.createSource(context.contentResolver, uri)) { decoder, _, _ ->
        decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
    }
    val out = ByteArrayOutputStream()
    bitmap.compress(Bitmap.CompressFormat.JPEG, JPEG_QUALITY, out)
    return out.toByteArray()
}

/** A small decode of a waiting picture; null when it is not one this phone reads. */
private fun preview(file: File): Bitmap? {
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeFile(file.path, bounds)
    var sample = 1
    while (maxOf(bounds.outWidth, bounds.outHeight) / (sample * 2) >= PREVIEW_PX) sample *= 2
    return BitmapFactory.decodeFile(file.path, BitmapFactory.Options().apply { inSampleSize = sample })
}

/** The tray above the field: each picture with how far it is, a way to take it out, and for a failed one why and again. */
@Composable
internal fun TrayStrip(items: List<TrayItem>, tray: Tray, why: (String) -> String) {
    if (items.isEmpty()) return
    val words = LocalWords.current
    val look = LocalLook.current
    val scope = rememberCoroutineScope()
    Column(Modifier.fillMaxWidth().background(look.colour(look.pair.surface)).padding(horizontal = 12.dp, vertical = 6.dp)
        .semantics { contentDescription = words.chat.tray }, verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            for (item in items) {
                key(item.key) {
                    // A video has no picture to show until it has been made ready.
                    val shown by produceState<Bitmap?>(null, item.key, item.state) {
                        value = withContext(Dispatchers.IO) { preview(tray.file(item.key)) ?: preview(tray.still(item.key)) }
                    }
                    Box(Modifier.size(TILE).clip(RoundedCornerShape(10.dp)).background(look.colour(look.pair.tint))) {
                        shown?.let { Image(it.asImageBitmap(), item.name, Modifier.fillMaxSize(), contentScale = ContentScale.Crop) }
                        // A file has no picture to show: its name.
                        if (shown == null) BasicText(item.name, Modifier.align(Alignment.Center).padding(4.dp),
                            style = style(look.pair.tintText, 12), maxLines = 3, overflow = TextOverflow.Ellipsis)
                        if (item.state == Upload.WAITING || item.state == Upload.PREPARING || item.state == Upload.SENDING) {
                            val said = if (item.state == Upload.PREPARING) words.chat.preparingVideo(item.name) else words.chat.uploading(item.name)
                            Box(Modifier.align(Alignment.BottomStart).fillMaxWidth().height(6.dp).background(look.colour(look.pair.border))
                                .semantics {
                                    contentDescription = said
                                    progressBarRangeInfo = ProgressBarRangeInfo(item.progress, 0f..1f)
                                }) {
                                Box(Modifier.fillMaxWidth(item.progress).height(6.dp).background(look.colour(look.pair.btn)))
                            }
                        }
                        Box(Modifier.align(Alignment.TopEnd).size(40.dp).clip(CircleShape).background(look.colour(look.pair.surface))
                            .clickable(role = Role.Button) { scope.launch(Dispatchers.IO) { tray.remove(item.key) } }
                            .semantics { contentDescription = words.chat.removeFile(item.name) }, contentAlignment = Alignment.Center) {
                            Icon(look.colour(look.pair.text), *CROSS, size = 16.dp)
                        }
                    }
                }
            }
        }
        for (item in items.filter { it.state == Upload.FAILED }) {
            ErrorBox(why(item.error.orEmpty()))
            SmallButton(words.common.retry) { scope.launch(Dispatchers.IO) { tray.retry(item.key) } }
        }
    }
}

/** The "+" before the field: pictures, or files (MED-22). */
@Composable
internal fun AddPictures(pick: () -> Unit) {
    val words = LocalWords.current
    val look = LocalLook.current
    Box(Modifier.size(48.dp).clip(CircleShape).clickable(role = Role.Button, onClick = pick)
        .semantics { contentDescription = words.chat.attach }, contentAlignment = Alignment.Center) {
        Icon(look.colour(look.pair.link), *PLUS)
    }
}
