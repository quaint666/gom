package io.github.quaint666.gom

import android.content.ContentResolver
import android.content.Intent
import android.net.Uri
import android.provider.OpenableColumns
import androidx.core.content.IntentCompat

/** Whether [intent] is another app's "Share". */
fun isShare(intent: Intent?): Boolean = intent?.action == Intent.ACTION_SEND || intent?.action == Intent.ACTION_SEND_MULTIPLE

/** What another app's "Share" carries: the words, and the files it names that may be read ([mayShare]). */
class Sent(val words: String, private val streams: List<Uri>, private val kind: String?) {
    /** The files to copy ([Shares.receive]); it asks each one's provider for its name, so call it off the main thread. */
    fun sources(resolver: ContentResolver): List<ShareSource> = streams.map { uri ->
        ShareSource(resolver.nameOf(uri), resolver.getType(uri) ?: kind ?: "application/octet-stream") { resolver.openInputStream(uri) }
    }
}

/** What [intent] shares with [app] (its package); null when it is not a share, or not a new one. */
fun sentBy(intent: Intent, app: String): Sent? {
    if (!isShare(intent)) return null
    // Opened again from the recent apps, Android hands back the old intent, whose files can no longer be read: it is not a new share.
    if (intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) return null
    val words = intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString().orEmpty()
    val uris = if (intent.action == Intent.ACTION_SEND) listOfNotNull(IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri::class.java))
        else IntentCompat.getParcelableArrayListExtra(intent, Intent.EXTRA_STREAM, Uri::class.java).orEmpty()
    val clip = intent.clipData
    val named = uris.ifEmpty { if (clip == null) emptyList() else List(clip.itemCount) { clip.getItemAt(it).uri }.filterNotNull() }
    return Sent(words, named.filter { mayShare(it.scheme, it.authority, app) }, intent.type?.takeIf { !it.endsWith("/*") })
}

/** What the sending app calls the file (Android's own column), else the last part of its address. */
private fun ContentResolver.nameOf(uri: Uri): String {
    val named = try {
        query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { if (it.moveToFirst()) it.getString(0) else null }
    } catch (_: RuntimeException) { null }
    return named?.takeIf { it.isNotBlank() } ?: uri.lastPathSegment?.substringAfterLast('/')?.takeIf { it.isNotBlank() } ?: "file"
}
