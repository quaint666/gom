package io.github.quaint666.gom.core.screens

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import io.github.quaint666.gom.core.Failure
import io.github.quaint666.gom.core.Gom
import io.github.quaint666.gom.core.say
import io.github.quaint666.gom.core.stickers.FoundPack
import io.github.quaint666.gom.core.stickers.StickerPacks
import io.github.quaint666.gom.core.stickers.stickerName
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * The pack of a sticker someone sent (`chat/stickerpack.tsx`, MED-16): its name, who made it and its stickers, to save or to let
 * go. [canSend] is false where nothing can be written.
 */
@Composable
internal fun PackSheet(gom: Gom, code: String, limits: Map<String, Any>, canSend: Boolean, send: (String) -> Unit, edit: (String) -> Unit,
    close: () -> Unit) {
    val words = LocalWords.current
    val look = LocalLook.current
    val scope = rememberCoroutineScope()
    val api = remember(gom) { StickerPacks { method, path, body -> gom.http.send(method, path, body) } }
    var found by remember(code) { mutableStateOf<FoundPack?>(null) }
    var saved by remember(code) { mutableStateOf(false) }
    var busy by remember(code) { mutableStateOf(false) }
    var refused by remember(code) { mutableStateOf<Failure?>(null) }
    LaunchedEffect(code) {
        val answer = withContext(Dispatchers.IO) { api.of(code) }
        saved = answer.pack?.saved == true
        found = answer
    }
    val pack = found?.pack
    Sheet(pack?.name ?: "…", close) {
        val failure = refused ?: found?.failure
        val gone = found != null && pack == null && failure == null
        LookTitle(if (gone) "" else pack?.name ?: "…", close)
        if (gone) Hint(words.stickers.gone)
        ErrorBox(failure?.let { words.say(it, limits) })
        if (pack != null) {
            Hint(if (pack.mine) words.stickers.byYou(pack.codes.size) else words.stickers.byMaker(pack.maker ?: "…", pack.codes.size))
            val usable = canSend && (pack.mine || saved || pack.standard)
            FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                for (one in pack.codes) Box(
                    Modifier.size(64.dp).clip(RoundedCornerShape(8.dp))
                        .clickable(enabled = usable, role = Role.Button) { send(one) }
                        .semantics { contentDescription = words.chat.sendSticker(stickerName(one)) },
                    contentAlignment = Alignment.Center,
                ) { StickerPicture(stickerArt(gom.stickers, one, 56.dp), 56.dp) }
            }
            if (saved && !pack.mine) Hint(words.stickers.savedNote)
            ButtonRow {
                if (pack.mine) Fit { Button(words.stickers.edit, secondary = true) { close(); edit(pack.id) } }
                else Fit {
                    Button(if (saved) words.stickers.unsave else words.stickers.save, secondary = saved, enabled = !busy) {
                        busy = true
                        refused = null
                        scope.launch {
                            val answer = withContext(Dispatchers.IO) { if (saved) api.unsave(pack.id) else api.save(pack.id, code) }
                            if (answer == null) saved = !saved else refused = answer
                            busy = false
                        }
                    }
                }
            }
        }
    }
}
