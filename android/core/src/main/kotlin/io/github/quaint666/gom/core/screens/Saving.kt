package io.github.quaint666.gom.core.screens

import android.content.ContentValues
import android.content.Context
import android.os.Environment
import android.provider.MediaStore
import io.github.quaint666.gom.core.Fetched
import java.io.IOException

/**
 * Puts a picture in the phone's Pictures, in a `Gom` folder, under [name]; false when it could not. No permission is asked: the app
 * adds a file of its own. Blocks: never on the main thread.
 */
fun savePicture(context: Context, name: String, picture: Fetched): Boolean {
    if (!picture.type.startsWith("image/")) return false
    val values = ContentValues().apply {
        put(MediaStore.MediaColumns.DISPLAY_NAME, name)
        put(MediaStore.MediaColumns.MIME_TYPE, picture.type)
        put(MediaStore.MediaColumns.RELATIVE_PATH, "${Environment.DIRECTORY_PICTURES}/Gom")
        // Not shown to other apps until it is whole.
        put(MediaStore.MediaColumns.IS_PENDING, 1)
    }
    val files = context.contentResolver
    val address = files.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values) ?: return false
    return try {
        files.openOutputStream(address)?.use { it.write(picture.bytes) } ?: throw IOException("not opened")
        files.update(address, ContentValues().apply { put(MediaStore.MediaColumns.IS_PENDING, 0) }, null, null)
        true
    } catch (_: IOException) {
        files.delete(address, null, null)
        false
    }
}
