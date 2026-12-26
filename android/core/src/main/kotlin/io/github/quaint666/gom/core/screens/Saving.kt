package io.github.quaint666.gom.core.screens

import android.content.ContentValues
import android.content.Context
import android.net.Uri
import android.os.Environment
import android.provider.MediaStore
import io.github.quaint666.gom.core.Fetched
import io.github.quaint666.gom.shared.Lists
import java.io.IOException
import java.io.OutputStream

/** The longest name a saved file is given, as the server stores one (MED-3). */
private const val NAME_CHARS = 120

/** Whether a file of this name installs or runs something: it is warned about, and asked before it is saved (MED-7). */
fun isAppFile(name: String): Boolean = name.contains('.') && name.substringAfterLast('.').trim().lowercase() in Lists.appFileEndings

/** A name that is only a name: no path, no control or direction-changing characters, never cut inside a letter (MED-3, PLT-33). */
fun cleanName(name: String, otherwise: String): String {
    val kept = name.substringAfterLast('/').substringAfterLast('\\')
        .filterNot { it.isISOControl() || it in '\u202A'..'\u202E' || it in '\u2066'..'\u2069' || it in "\u200E\u200F\u061C" }
    val cut = if (kept.length <= NAME_CHARS) kept
        else kept.take(if (kept[NAME_CHARS - 1].isHighSurrogate()) NAME_CHARS - 1 else NAME_CHARS)
    return cut.takeUnless { it.isBlank() || it == "." || it == ".." } ?: otherwise
}

/** The folder of the phone and the list of the media store that a file of this type goes into (MED-32). */
fun placeOf(type: String): Pair<String, () -> Uri> = when {
    type.startsWith("image/") -> Environment.DIRECTORY_PICTURES to { MediaStore.Images.Media.EXTERNAL_CONTENT_URI }
    type.startsWith("video/") -> Environment.DIRECTORY_MOVIES to { MediaStore.Video.Media.EXTERNAL_CONTENT_URI }
    type.startsWith("audio/") -> Environment.DIRECTORY_MUSIC to { MediaStore.Audio.Media.EXTERNAL_CONTENT_URI }
    else -> Environment.DIRECTORY_DOWNLOADS to { MediaStore.Downloads.EXTERNAL_CONTENT_URI }
}

/**
 * Puts a file in a `Gom` folder of the phone, by its kind, as [write] writes it; false when it could not. No permission is asked:
 * the app adds a file of its own. Blocks: never on the main thread.
 */
fun saveCopy(context: Context, name: String, type: String, write: (OutputStream) -> Unit): Boolean {
    val (folder, list) = placeOf(type)
    val values = ContentValues().apply {
        put(MediaStore.MediaColumns.DISPLAY_NAME, cleanName(name, "gom"))
        put(MediaStore.MediaColumns.MIME_TYPE, type)
        put(MediaStore.MediaColumns.RELATIVE_PATH, "$folder/Gom")
        // Not shown to other apps until it is whole.
        put(MediaStore.MediaColumns.IS_PENDING, 1)
    }
    val files = context.contentResolver
    val address = try {
        files.insert(list(), values)
    } catch (_: IllegalArgumentException) {
        null
    } ?: return false
    return try {
        files.openOutputStream(address)?.use(write) ?: throw IOException("not opened")
        files.update(address, ContentValues().apply { put(MediaStore.MediaColumns.IS_PENDING, 0) }, null, null)
        true
    } catch (_: IOException) {
        files.delete(address, null, null)
        false
    }
}

/** A picture into the phone's Pictures. */
fun savePicture(context: Context, name: String, picture: Fetched): Boolean =
    picture.type.startsWith("image/") && saveCopy(context, name, picture.type) { it.write(picture.bytes) }
