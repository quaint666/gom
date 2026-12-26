package io.github.quaint666.gom.calls

import android.graphics.BitmapFactory
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import io.github.quaint666.gom.core.GomHttp
import java.io.IOException
import java.util.concurrent.ConcurrentHashMap
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/**
 * The other person's picture on the call screen: fetched with the app's own sign-in ([GomHttp]),
 * by the picture's id alone, and kept while the app runs. None, or one that fails to come, leaves the initials.
 */
object CallPictures {
    private val kept = ConcurrentHashMap<String, ImageBitmap>()

    suspend fun load(http: GomHttp, avatar: String): ImageBitmap? {
        if (!CallProtocol.isId(avatar)) return null
        kept[avatar]?.let { return it }
        return withContext(Dispatchers.IO) {
            try {
                http.execute(http.request("/api/avatars/$avatar").get().build()).use { r ->
                    if (!r.isSuccessful) return@use null
                    val bytes = r.body.bytes()
                    BitmapFactory.decodeByteArray(bytes, 0, bytes.size)?.asImageBitmap()?.also { kept[avatar] = it }
                }
            } catch (_: IOException) { null }
        }
    }
}
