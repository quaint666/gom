package io.github.quaint666.gom.core.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import io.github.quaint666.gom.shared.Colours

/** The one control on a picture that may be changed (UX-42): a pencil on its corner, named [label]. */
@Composable
internal fun Pencil(label: String, modifier: Modifier = Modifier, size: Int = 36, act: () -> Unit) {
    val look = LocalLook.current
    Box(modifier.size(size.dp).clip(CircleShape).background(look.colour(look.pair.btn)).clickable(role = Role.Button, onClick = act)
        .semantics { contentDescription = label }, contentAlignment = Alignment.Center) {
        Icon(look.colour(Colours.onBtn), *ICON_PENCIL, size = (size / 2).dp)
    }
}

/** A [PictureMenu] asked for by a pencil that cannot draw it where it stands. */
internal class PictureAsk(val title: String, val choose: () -> Unit, val removeWords: String, val remove: () -> Unit)

/** What a pencil offers where a picture is there: another, a look at it ([view], where that is not a press away), or none. */
@Composable
internal fun PictureMenu(title: String, close: () -> Unit, choose: () -> Unit, removeWords: String, remove: () -> Unit,
    viewWords: String = "", view: (() -> Unit)? = null) {
    Sheet(title, close, menu = true) {
        Choice(title, CAMERA_STROKES) { close(); choose() }
        view?.let { Choice(viewWords, ICON_EYE) { close(); it() } }
        Choice(removeWords, ICON_TRASH, Colours.errText) { close(); remove() }
    }
}
