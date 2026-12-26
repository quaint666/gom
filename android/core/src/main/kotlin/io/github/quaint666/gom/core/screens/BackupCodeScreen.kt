package io.github.quaint666.gom.core.screens

import android.content.ClipData
import android.os.PersistableBundle
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.ClipEntry
import androidx.compose.ui.platform.LocalClipboard
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import kotlinx.coroutines.launch

/**
 * The new backup code, in groups of four, to copy or write down. It stays, also over a restart of the app, until the person says it
 * is saved (ACC-29, ACC-40).
 */
@Composable
fun BackupCodeScreen(code: String, saved: () -> Unit) {
    val words = LocalWords.current
    val grouped = code.chunked(4).joinToString(" ")
    val clipboard = LocalClipboard.current
    val scope = rememberCoroutineScope()
    var copied by remember { mutableStateOf(false) }
    Door {
        Title(words.settings.backupTitle)
        BasicText(
            grouped, Modifier.fillMaxWidth(),
            style = style(LocalLook.current.pair.text, 20, FontWeight.SemiBold, TextAlign.Center).copy(fontFamily = FontFamily.Monospace),
        )
        Hint(words.settings.backupNote, centred = true)
        Button(words.settings.backupCopy, secondary = true) {
            scope.launch {
                val clip = ClipData.newPlainText(null, grouped)
                // Android then does not show it in the clipboard's preview; its own name for it, which Android 12 has no constant for.
                clip.description.extras = PersistableBundle().apply { putBoolean("android.content.extra.IS_SENSITIVE", true) }
                clipboard.setClipEntry(ClipEntry(clip))
                copied = true
            }
        }
        Button(words.settings.backupDone, act = saved)
        if (copied) Hint(words.friends.copied, centred = true)
    }
}
