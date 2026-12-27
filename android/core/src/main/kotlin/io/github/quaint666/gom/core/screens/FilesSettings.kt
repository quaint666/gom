package io.github.quaint666.gom.core.screens

import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import io.github.quaint666.gom.core.Gom
import io.github.quaint666.gom.core.MEDIA_CHOICES
import java.util.Locale
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

private const val MEGABYTE = 1024L * 1024
private const val GIGABYTE = 1024 * MEGABYTE

/** "312 MB", "1.4 GB". */
internal fun room(bytes: Long): String = when {
    bytes < GIGABYTE -> "${(bytes + MEGABYTE / 2) / MEGABYTE} MB"
    bytes % GIGABYTE == 0L -> "${bytes / GIGABYTE} GB"
    else -> String.format(Locale.ROOT, "%.1f GB", bytes.toDouble() / GIGABYTE)
}

/** The files kept on this phone: how much room they take, the most they may, and their clearing (MED-46). */
@Composable
internal fun FilesPart(gom: Gom, data: SettingsData, back: () -> Unit) {
    val words = LocalWords.current
    val look = LocalLook.current
    val scope = rememberCoroutineScope()
    var most by remember { mutableStateOf(gom.kept.mediaMost ?: MEDIA_CHOICES.first()) }
    var cleared by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) { data.filesSize = withContext(Dispatchers.IO) { gom.media.size() } }

    /** Does [change] to what is kept, then says what is left. */
    fun then(change: () -> Unit) {
        scope.launch {
            data.filesSize = withContext(Dispatchers.IO) {
                change()
                gom.media.size()
            }
        }
    }

    SettingsPage(words.settings.files, back) {
        BasicText(room(data.filesSize), style = style(look.pair.text, 24))
        Hint(words.settings.filesNote)
        SectionTitle(words.settings.filesMost)
        Segments(MEDIA_CHOICES.map { it to room(it) }, most) { chosen ->
            most = chosen
            cleared = false
            then {
                gom.kept.mediaMost = chosen
                gom.media.trim()
            }
        }
        Button(words.settings.filesClear, secondary = true) {
            cleared = true
            then(gom.media::clear)
        }
        if (cleared) Hint(words.settings.filesCleared)
    }
}
