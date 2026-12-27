package io.github.quaint666.gom.core.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import io.github.quaint666.gom.core.Pictures

/** How many readers' faces the line shows (MSG-37). */
private const val FACES = 3

/** The line under your newest message once it is read: who by, and what it says. [readers] are names with their pictures. */
class SeenMark(val message: String, val text: String, val readers: List<Pair<String, String?>>)

@Composable
fun SeenLine(mark: SeenMark, pictures: Pictures) {
    Row(Modifier.padding(top = 2.dp, bottom = 4.dp), horizontalArrangement = Arrangement.spacedBy(4.dp),
        verticalAlignment = Alignment.CenterVertically) {
        Row(horizontalArrangement = Arrangement.spacedBy((-4).dp)) {
            for ((name, picture) in mark.readers.take(FACES)) Avatar(name, picture, pictures, 18.dp)
        }
        BasicText(mark.text, style = style(LocalLook.current.pair.muted, 13))
    }
}
