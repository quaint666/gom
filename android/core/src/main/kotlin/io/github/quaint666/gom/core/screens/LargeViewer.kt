package io.github.quaint666.gom.core.screens

import android.animation.ValueAnimator
import android.widget.ImageView
import androidx.activity.compose.BackHandler
import androidx.compose.ui.unit.dp
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.viewinterop.AndroidView
import io.github.quaint666.gom.core.Fetched
import io.github.quaint666.gom.core.Pictures
import io.github.quaint666.gom.core.stickers.decodeSticker
import io.github.quaint666.gom.core.stickers.play
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** A profile picture, a group's picture or a [cover] to be looked at on its own (MED-19); [name] is whose it is. */
internal class LargePicture(val id: String, val name: String, val cover: Boolean = false)

/** Shows one in the viewer. There is one viewer, over everything. */
internal val LocalLarge = staticCompositionLocalOf<(LargePicture) -> Unit> { {} }

/** A press opens [picture] in the viewer, named [label] for TalkBack; nothing where there is no picture. */
@Composable
internal fun Modifier.opensLarge(picture: LargePicture?, label: String): Modifier {
    if (picture == null) return this
    val show = LocalLarge.current
    return clickable(role = Role.Button) { show(picture) }.semantics { contentDescription = label }
}

/** The large picture, black around it, with save and one zoom (MED-19). */
@Composable
internal fun LargeViewer(pictures: Pictures, shown: LargePicture, close: () -> Unit) {
    val words = LocalWords.current
    val context = LocalContext.current.applicationContext
    val scope = rememberCoroutineScope()
    val zoom = rememberZoom()
    var note by remember { mutableStateOf<String?>(null) }
    var failed by remember { mutableStateOf(false) }
    val fetched by produceState<Fetched?>(null, shown) {
        value = withContext(Dispatchers.IO) { pictures.large(shown.id, shown.cover, ValueAnimator.areAnimatorsEnabled()) }
        failed = value == null
    }
    BackHandler(onBack = close)
    Column(Modifier.fillMaxSize().background(Color.Black).pointerInput(Unit) { detectTapGestures {} }.safeDrawingPadding()
        .semantics { contentDescription = words.chat.viewer }) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
            ViewerButton(words.chat.save, SAVE_ICON, enabled = fetched != null) {
                val picture = fetched ?: return@ViewerButton
                scope.launch {
                    val saved = withContext(Dispatchers.IO) { savePicture(context, shown.name, picture) }
                    note = if (saved) words.settings.pictureSaved else words.errors.other
                }
            }
            ViewerButton(words.common.close, CLOSE_ICON, act = close)
        }
        Box(Modifier.weight(1f).fillMaxWidth().clipToBounds().zooms(zoom, shown), contentAlignment = Alignment.Center) {
            val drawable = remember(fetched) { fetched?.let { decodeSticker(it.bytes) } }
            // What the app drew of it already stands in until the large one is here (MED-55).
            val standing = remember(shown) { pictures.held(shown.id) }
            if (drawable == null) {
                if (standing != null) Image(standing.asImageBitmap(), shown.name, Modifier.fillMaxSize().zoomedBy(zoom), contentScale = ContentScale.Fit)
                if (failed) BasicText(words.errors.network, Modifier.background(Color.Black.copy(alpha = 0.6f)).padding(8.dp), style = style(WHITE, 14))
                else if (standing == null) Opening()
            } else {
                AndroidView({ ImageView(it) }, Modifier.fillMaxSize().zoomedBy(zoom).clearAndSetSemantics {}, update = { view ->
                    view.setImageDrawable(drawable)
                    play(drawable)
                })
            }
        }
        note?.let { BasicText(it, Modifier.fillMaxWidth(), style = style(WHITE, 14)) }
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.Center) {
            ViewerButton(words.chat.zoomOut, OUT_ICON, enabled = zoom.zoomed, act = zoom::further)
            ViewerButton(words.chat.zoomIn, IN_ICON, enabled = !zoom.full, act = zoom::closer)
        }
    }
}
