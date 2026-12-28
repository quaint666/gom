package io.github.quaint666.gom.core.screens

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyGridState
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusManager
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.platform.SoftwareKeyboardController
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.min
import io.github.quaint666.gom.core.Gom
import io.github.quaint666.gom.core.stickers.Pack
import io.github.quaint666.gom.core.stickers.StickerPacks
import io.github.quaint666.gom.core.stickers.stickerName
import io.github.quaint666.gom.shared.Group
import io.github.quaint666.gom.shared.Lists
import io.github.quaint666.gom.shared.Words
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

// The panel of emoji and stickers under the message field (`chat/picker.tsx`, MED-24).

private val SMILE = arrayOf("M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0 -18z", "M8 14.5s1.5 2 4 2 4-2 4-2", "M9 9.5h.01", "M15 9.5h.01")

private val GEAR = arrayOf("M12 15a3 3 0 1 0 0 -6 3 3 0 0 0 0 6z",
    "M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1 -2.8 2.8l-.1-.1a1.7 1.7 0 0 0 -1.8 -.3 1.7 1.7 0 0 0 -1 1.5V21a2 2 0 1 1 -4 0v-.1a1.7 1.7 0 0 0 -1.1 -1.5 1.7 1.7 0 0 0 -1.8 .3l-.1.1a2 2 0 1 1 -2.8 -2.8l.1-.1a1.7 1.7 0 0 0 .3 -1.8 1.7 1.7 0 0 0 -1.5 -1H3a2 2 0 1 1 0 -4h.1a1.7 1.7 0 0 0 1.5 -1.1 1.7 1.7 0 0 0 -.3 -1.8l-.1-.1a2 2 0 1 1 2.8 -2.8l.1.1a1.7 1.7 0 0 0 1.8 .3H9a1.7 1.7 0 0 0 1 -1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8 -.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0 -.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0 -1.5 1z")

/** "Gần đây", where a pack or a group is chosen by its place. */
private const val RECENT = -1

/** The panel's button in the composer, and what typing does to the panel. */
class Smile(val open: Boolean, val toggle: () -> Unit, val typing: () -> Unit)

/** Outlives the screen, so that a pack taken out is told to the server also when the person leaves at once. */
private val later = CoroutineScope(Dispatchers.IO)

/** A pack taken out of the panel a moment ago, which can still be brought back; [hidden] when it is everyone's. */
class Taken(val pack: Pack, val hidden: Boolean)

/** How the panel of one conversation stands; open or not is kept when the screen turns. */
class Panel(private val gom: Gom, private val me: String, private val opened: MutableState<Boolean>,
    private val focus: FocusManager, private val keyboard: SoftwareKeyboardController?) {
    val api = StickerPacks { method, path, body -> gom.http.send(method, path, body) }
    val open: Boolean get() = opened.value
    var emoji by mutableStateOf(false)
    /** The pack and the group shown, by their place; null until one is chosen. */
    var pack by mutableStateOf<Int?>(null)
    var group by mutableStateOf<Int?>(null)
    /** Counts what was used, so that "Gần đây" is read again. */
    var used by mutableIntStateOf(0)
    var packs by mutableStateOf(emptyList<Pack>())
    var taken by mutableStateOf<Taken?>(null)

    fun toggle() {
        if (open) return close()
        // In the keyboard's place.
        focus.clearFocus()
        keyboard?.hide()
        emoji = gom.recents.onEmoji(me)
        // Opens on "Gần đây" when there is some, and then stays where the person puts it.
        pack = if (gom.recents.stickers(me).isEmpty()) 0 else RECENT
        group = if (gom.recents.emoji(me).isEmpty()) 0 else RECENT
        opened.value = true
    }

    fun close() {
        if (!open) return
        opened.value = false
        settle()
    }

    fun tab(onEmoji: Boolean) {
        emoji = onEmoji
        gom.recents.chose(me, onEmoji)
    }

    fun smile() = Smile(open, ::toggle, ::close)

    fun take(taking: Pack, hidden: Boolean) {
        settle()
        taken = Taken(taking, hidden)
    }

    /** The server is told of what was taken out. */
    fun settle() {
        val told = taken ?: return
        taken = null
        packs = packs.filter { it.id != told.pack.id }
        later.launch { if (told.hidden) api.hide(told.pack.id) else api.unsave(told.pack.id) }
    }
}

@Composable
internal fun rememberPanel(gom: Gom, me: String, chat: String): Panel {
    val opened = rememberSaveable(chat) { mutableStateOf(false) }
    val focus = LocalFocusManager.current
    val keyboard = LocalSoftwareKeyboardController.current
    val panel = remember(chat) { Panel(gom, me, opened, focus, keyboard) }
    DisposableEffect(panel) { onDispose { panel.settle() } }
    return panel
}

/** A press on what this is on puts [panel] away, and still does what it was for. */
internal fun Modifier.closing(panel: Panel): Modifier = pointerInput(panel) {
    awaitEachGesture {
        awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
        panel.close()
    }
}

@Composable
internal fun SmileButton(smile: Smile) {
    val words = LocalWords.current
    val look = LocalLook.current
    Box(
        Modifier.size(44.dp).clip(CircleShape).clickable(role = Role.Button, onClick = smile.toggle)
            .semantics { contentDescription = words.chat.picker },
        contentAlignment = Alignment.Center,
    ) { Icon(look.colour(if (smile.open) look.pair.link else look.pair.muted), *SMILE) }
}

private fun Words.groupName(group: Group): String = when (group.key) {
    "smileys" -> emojiGroups.smileys
    "people" -> emojiGroups.people
    "nature" -> emojiGroups.nature
    "food" -> emojiGroups.food
    "travel" -> emojiGroups.travel
    "activities" -> emojiGroups.activities
    "objects" -> emojiGroups.objects
    "symbols" -> emojiGroups.symbols
    "flags" -> emojiGroups.flags
    else -> ""
}

/** The panel, where the keyboard would be: a tab of emoji and a tab of stickers. Back puts it away. */
@Composable
internal fun PickerPanel(gom: Gom, me: String, panel: Panel, sticker: (String) -> Unit, emoji: (String) -> Unit, manage: (String?) -> Unit) {
    val words = LocalWords.current
    val look = LocalLook.current
    BackHandler { panel.close() }
    // Never more than the messages are left room beside, on a phone held sideways too.
    val window = with(LocalDensity.current) { LocalWindowInfo.current.containerSize.height.toDp() }
    Column(Modifier.fillMaxWidth().height(min(320.dp, window * 0.45f)).background(look.colour(look.pair.surface))) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp).selectableGroup(), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            PanelTab("Emoji", panel.emoji) { panel.tab(true) }
            PanelTab(words.common.sticker, !panel.emoji) { panel.tab(false) }
        }
        if (panel.emoji) Emoji(gom, me, panel, emoji) else Stickers(gom, me, panel, sticker, manage)
    }
}

@Composable
private fun RowScope.PanelTab(label: String, chosen: Boolean, choose: () -> Unit) {
    val look = LocalLook.current
    // The open one is underlined, as on the pages.
    Column(
        Modifier.weight(1f).heightIn(min = 44.dp).selectable(selected = chosen, role = Role.Tab, onClick = choose),
        horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Bottom,
    ) {
        BasicText(label, Modifier.padding(vertical = 10.dp), style = style(if (chosen) look.pair.text else look.pair.muted, 15, FontWeight.SemiBold))
        Box(Modifier.fillMaxWidth().height(2.dp).background(if (chosen) look.colour(look.pair.link) else Color.Transparent))
    }
}

/** One of the row of packs or groups, lit when it is the one shown. */
@Composable
private fun Chooser(name: String, chosen: Boolean, choose: () -> Unit, face: @Composable () -> Unit) {
    val look = LocalLook.current
    Box(
        Modifier.size(44.dp).clip(RoundedCornerShape(8.dp)).background(look.colour(if (chosen) look.pair.tint else look.pair.surface))
            .selectable(selected = chosen, role = Role.Tab, onClick = choose).semantics { contentDescription = name },
        contentAlignment = Alignment.Center,
    ) { face() }
}

@Composable
private fun Face(text: String) = BasicText(text, style = style(LocalLook.current.pair.text, 22, align = TextAlign.Center))

@Composable
private fun PanelHeading(text: String) = BasicText(text, style = style(LocalLook.current.pair.muted, 13, FontWeight.SemiBold))

@Composable
private fun Emoji(gom: Gom, me: String, panel: Panel, put: (String) -> Unit) {
    val words = LocalWords.current
    // As it was when the panel or the group was opened, so that what is tapped does not move under the finger.
    val recent = remember(panel.group, panel.used) { gom.recents.emoji(me) }
    val at = (panel.group ?: RECENT).let { if (it == RECENT && recent.isEmpty()) 0 else it.coerceAtMost(Lists.emojiGroups.lastIndex) }
    val shown = if (at == RECENT) recent else Lists.emojiGroups[at].items
    val name = if (at == RECENT) words.common.recent else words.groupName(Lists.emojiGroups[at])
    LazyRow(Modifier.fillMaxWidth().selectableGroup(), contentPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp)) {
        if (recent.isNotEmpty()) item(key = "recent") {
            Chooser(words.common.recent, at == RECENT, { panel.group = RECENT }) { Face("🕘") }
        }
        items(Lists.emojiGroups.size, key = { Lists.emojiGroups[it].key }) { index ->
            val group = Lists.emojiGroups[index]
            Chooser(words.groupName(group), at == index, { panel.group = index }) { Face(group.items.first()) }
        }
    }
    // Another group is shown from its start.
    val grid = remember(at) { LazyGridState() }
    LazyVerticalGrid(GridCells.Adaptive(44.dp), Modifier.fillMaxWidth(), grid, PaddingValues(start = 12.dp, end = 12.dp, bottom = 12.dp)) {
        item(span = { GridItemSpan(maxLineSpan) }) { PanelHeading(name) }
        items(shown, key = { it }) { emoji ->
            Box(
                Modifier.size(44.dp).clip(RoundedCornerShape(8.dp)).clickable(role = Role.Button) { put(emoji) }
                    .semantics { contentDescription = emoji },
                contentAlignment = Alignment.Center,
            ) { Face(emoji) }
        }
    }
}

@Composable
private fun Stickers(gom: Gom, me: String, panel: Panel, send: (String) -> Unit, manage: (String?) -> Unit) {
    val words = LocalWords.current
    // Asked each time the tab is opened; with no connection, what was held before and Gom's own.
    LaunchedEffect(panel) { withContext(Dispatchers.IO) { panel.api.panel() }?.let { panel.packs = it } }
    val taken = panel.taken
    LaunchedEffect(taken) {
        if (taken == null) return@LaunchedEffect
        delay(Lists.PACK_UNDO_MS)
        panel.settle()
    }
    val recent = remember(panel.used) { gom.recents.stickers(me) }
    val mine = panel.packs.filter { it.id != taken?.pack?.id }
    // What is the person's comes first, then Gom's own.
    val packs: List<Triple<String, List<String>, Pack?>> = mine.map { Triple(it.name, it.codes, it) } +
        Lists.stickerPacks.map { Triple(words.groupName(it), it.items, null) }
    val at = (panel.pack ?: RECENT).let { if (it == RECENT && recent.isEmpty()) 0 else it.coerceAtMost(packs.lastIndex) }
    val shown = if (at == RECENT) recent else packs[at].second
    val name = if (at == RECENT) words.common.recent else packs[at].first
    val here = if (at == RECENT) null else packs[at].third
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        LazyRow(Modifier.weight(1f).selectableGroup(), contentPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp)) {
            if (recent.isNotEmpty()) item(key = "recent") {
                Chooser(words.common.recent, at == RECENT, { panel.pack = RECENT }) { Face("🕘") }
            }
            items(packs.size) { index ->
                val pack = packs[index]
                Chooser(pack.first, at == index, { panel.pack = index }) {
                    StickerPicture(stickerArt(gom.stickers, pack.second.first(), 26.dp), 26.dp)
                }
            }
        }
        // The gear stays in sight beside the row, however many packs there are.
        Box(
            Modifier.padding(end = 8.dp).size(44.dp).clip(RoundedCornerShape(8.dp)).clickable(role = Role.Button) { manage(null) }
                .semantics { contentDescription = words.stickers.manage },
            contentAlignment = Alignment.Center,
        ) { Icon(LocalLook.current.colour(LocalLook.current.pair.muted), *GEAR) }
    }
    val grid = remember(at) { LazyGridState() }
    LazyVerticalGrid(GridCells.Adaptive(64.dp), Modifier.fillMaxWidth(), grid, PaddingValues(start = 12.dp, end = 12.dp, bottom = 12.dp)) {
        item(span = { GridItemSpan(maxLineSpan) }) {
            Row(Modifier.fillMaxWidth().heightIn(min = 44.dp), verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.weight(1f)) { PanelHeading(name) }
                if (here != null && here.mine) {
                    val edit = words.stickers.edit
                    LinkWords(words.stickers.editShort, Modifier.semantics { contentDescription = edit }) { manage(here.id) }
                } else if (here != null) {
                    if (here.saved) LinkWords(words.stickers.unsave) { panel.take(here, hidden = false) }
                    else if (here.standard) LinkWords(words.stickers.hide) { panel.take(here, hidden = true) }
                }
            }
        }
        if (taken != null) item(span = { GridItemSpan(maxLineSpan) }) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.weight(1f)) {
                    Hint(if (taken.hidden) words.stickers.hidden(taken.pack.name) else words.stickers.unsaved(taken.pack.name))
                }
                LinkWords(words.stickers.undo, Modifier.widthIn(min = 44.dp)) { panel.taken = null }
            }
        }
        items(shown, key = { it }) { code ->
            Box(
                Modifier.size(64.dp).clip(RoundedCornerShape(8.dp)).clickable(role = Role.Button) { send(code) }
                    .semantics { contentDescription = words.chat.sendSticker(stickerName(code)) },
                contentAlignment = Alignment.Center,
            ) { StickerPicture(stickerArt(gom.stickers, code, 56.dp), 56.dp) }
        }
        item(span = { GridItemSpan(maxLineSpan) }) { Hint(words.chat.stickerCredit) }
    }
}
