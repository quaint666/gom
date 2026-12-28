package io.github.quaint666.gom.core.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import io.github.quaint666.gom.core.owner.ManageApi
import io.github.quaint666.gom.core.owner.OwnerPack
import io.github.quaint666.gom.core.stickers.StickerArt

/**
 * Every pack in Gom, each folded away until asked for. The owner's own can be offered to everyone; another person's can only be
 * looked at or removed. Who saved or sent one is not shown, and not known here.
 */
@Composable
internal fun PacksPart(api: ManageApi, art: StickerArt, ownGomId: String, ownName: String, back: () -> Unit) {
    val words = LocalWords.current
    val acting = rememberActing()
    val packs = listed(api.held, "packs") { api.packs() }
    var open by rememberSaveable { mutableStateOf(emptyList<String>()) }
    var removing by rememberSaveable { mutableStateOf<String?>(null) }

    SettingsPage(words.owner.stickers, back) {
        Hint(words.owner.stickersNote)
        ErrorBox((acting.failure ?: packs.failure)?.let { words.saySettings(it) })
        val all = packs.value
        if (all == null) {
            Waiting(packs)
            return@SettingsPage
        }
        if (all.isEmpty()) Hint(words.owner.noPacks)
        for (pack in all) key(pack.id) {
            NavGroup {
                FoldRow(pack.name, words.owner.packLine(pack.maker ?: ownName, pack.count, pack.standard), pack.id in open) {
                    open = if (pack.id in open) open - pack.id else open + pack.id
                }
            }
            if (pack.id in open) OwnerCard {
                val own = pack.makerGomId == null || pack.makerGomId == ownGomId
                if (own) {
                    Toggle(words.owner.standardLabel, pack.standard) { on ->
                        acting.act({ api.setStandard(pack.id, on) }) { packs.again() }
                    }
                    Hint(words.owner.standardHint)
                }
                Pictures(pack, art)
                if (!own) DangerButton(words.owner.wipePack, solid = false) { removing = pack.id }
            }
        }
    }
    val pack = packs.value?.firstOrNull { it.id == removing } ?: return
    Asked(words.owner.wipeTitle(pack.name), "${words.owner.wipeThing(pack.maker ?: ownName, pack.count)} · ${words.owner.wipeEffect}",
        words.owner.wipePack, words.common.cancel, { removing = null }) {
        removing = null
        acting.act({ api.removePack(pack.id) }) { packs.again() }
    }
}

@Composable
private fun Pictures(pack: OwnerPack, art: StickerArt) {
    FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        for (sticker in pack.stickers) key(sticker.id) { StickerPicture(stickerArt(art, sticker.code, 44.dp), 44.dp) }
    }
}
