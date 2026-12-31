package io.github.quaint666.gom.core.screens

import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.setTextAndPlaceCursorAtEnd
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import io.github.quaint666.gom.core.Doors
import io.github.quaint666.gom.core.Failure
import io.github.quaint666.gom.core.Gom
import io.github.quaint666.gom.core.number
import io.github.quaint666.gom.core.settings.SettingsApi
import io.github.quaint666.gom.core.stickers.Pack
import io.github.quaint666.gom.core.stickers.StickerPacks
import io.github.quaint666.gom.core.text
import io.github.quaint666.gom.shared.Colours
import java.io.InputStream
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** The part of Settings for the person's own sticker packs. */
internal const val MY_STICKERS = "mystickers"

private const val MY_PACKS = "my-packs"

/**
 * "My stickers" (`pages/mystickers.tsx`, MED-16): the packs the person made, saved and hid, and one of theirs being made or changed.
 * A picture goes up as it is: the server makes the sticker. [editing] and [open] say which pack is being changed (none yet for a
 * new one), and are kept with [name] when Android ends the app.
 */
private class MyPacks(private val gom: Gom, private val scope: CoroutineScope, private val editingState: MutableState<Boolean>,
    private val openState: MutableState<String?>, val name: TextFieldState, private val counted: () -> (Int) -> Unit) {
    private val api = StickerPacks { method, path, body -> gom.http.send(method, path, body) }
    private val pictures = SettingsApi(gom.http)
    @Suppress("UNCHECKED_CAST")
    var packs by mutableStateOf(gom.seen.pages[MY_PACKS] as List<Pack>?)
        private set
    var limits by mutableStateOf(gom.client.kept()?.limits.orEmpty())
        private set
    var failure by mutableStateOf<Failure?>(null)
        private set
    var nameFirst by mutableStateOf(false)
        private set
    /** A request is under way, or pictures are going up: a second tap is dropped (UX-2). */
    var busy by mutableStateOf(false)
        private set
    var adding by mutableStateOf(false)
        private set
    val editing: Boolean get() = editingState.value
    val open: String? get() = openState.value
    /** The pack being changed, once the server has it. */
    val pack: Pack? get() = open?.let { id -> packs?.firstOrNull { it.id == id } }

    /** Reads the packs; then [wanted], one of the person's, is opened. */
    suspend fun load(wanted: String? = null) {
        if (limits.isEmpty()) limits = withContext(Dispatchers.IO) { gom.client.kept() ?: gom.client.read() }?.limits.orEmpty()
        val listed = withContext(Dispatchers.IO) { api.all() }
        val all = listed.packs
        if (all == null) {
            failure = listed.failure
            return
        }
        packs = all
        counted()(all.count { it.mine })
        all.firstOrNull { it.id == wanted && it.mine }?.let(::begin)
        // Deleted or removed meanwhile.
        if (editing && open != null && pack == null) editingState.value = false
    }

    fun begin(chosen: Pack?) {
        failure = null
        nameFirst = false
        openState.value = chosen?.id
        name.setTextAndPlaceCursorAtEnd(chosen?.name.orEmpty())
        editingState.value = true
    }

    /** The pack exists on the server before a picture goes to it: made when the first one is added, or when the name is kept. */
    private suspend fun ensure(): String? {
        open?.let { return it }
        val typed = name.text.toString().trim()
        if (typed.isEmpty()) {
            nameFirst = true
            return null
        }
        val made = withContext(Dispatchers.IO) { api.create(typed) }
        val id = made.id
        if (id == null) {
            failure = made.failure
            return null
        }
        packs = listOf(Pack(id, typed, standard = false, mine = true, saved = false, hidden = false, maker = null, codes = emptyList())) +
            packs.orEmpty()
        counted()(packs.orEmpty().count { it.mine })
        openState.value = id
        return id
    }

    /** [read] gives the bytes of one of the [chosen] pictures, [type] what it says it is. */
    fun add(chosen: List<Uri>, type: (Uri) -> String?, read: (Uri) -> InputStream?) {
        if (busy || adding || !editing || chosen.isEmpty()) return
        adding = true
        failure = null
        nameFirst = false
        scope.launch {
            val id = ensure()
            val most = limits.number("stickerBytes").takeIf { it > 0 } ?: MOST_PICTURE_BYTES
            for (uri in chosen) {
                // Left the pack meanwhile.
                if (id == null || !editing || open != id) break
                val answer = withContext(Dispatchers.IO) { pictures.setPictureAt(api.addPath(id), type(uri), { read(uri) }, most, "POST", "sticker_too_large") }
                when (answer) {
                    is Doors.Answered.Ok -> answer.body.text("code")?.let { code ->
                        packs = packs?.map { if (it.id == id) it.copy(codes = it.codes + code) else it }
                    }
                    is Doors.Answered.Refused -> {
                        if (failure == null) failure = answer.failure
                        if (answer.failure.code == "pack_full") break
                    }
                }
            }
            adding = false
        }
    }

    fun remove(code: String) = act {
        val refused = withContext(Dispatchers.IO) { api.remove(code) }
        if (refused != null) failure = refused
        else packs = packs?.map { if (it.id == open) it.copy(codes = it.codes - code) else it }
    }

    /** Done, or back: the name is kept if it changed, and the list shows again. */
    fun finish() {
        if (busy) return
        val typed = name.text.toString().trim()
        // Nothing made yet: nothing to keep. A pack still being made is left as the server makes it.
        if (open == null && (typed.isEmpty() || adding)) {
            editingState.value = false
            return
        }
        act {
            val id = ensure() ?: return@act
            val before = pack?.name
            if (before != null && before != typed) {
                if (typed.isEmpty()) {
                    nameFirst = true
                    return@act
                }
                val refused = withContext(Dispatchers.IO) { api.rename(id, typed) }
                if (refused != null) {
                    failure = refused
                    return@act
                }
            }
            editingState.value = false
            load()
        }
    }

    fun delete(id: String) = act {
        val refused = withContext(Dispatchers.IO) { api.delete(id) }
        if (refused != null) failure = refused
        else {
            editingState.value = false
            load()
        }
    }

    fun unsave(id: String) = change { api.unsave(id) }

    fun showAgain(id: String) = change { api.show(id) }

    private fun change(request: () -> Failure?) = act {
        val refused = withContext(Dispatchers.IO) { request() }
        load()
        if (refused != null) failure = refused
    }

    private fun act(run: suspend () -> Unit) {
        if (busy) return
        busy = true
        failure = null
        nameFirst = false
        scope.launch {
            run()
            busy = false
        }
    }
}

/** [start] is a pack of the person's to open at once; [counted] is told how many they made. */
@Composable
internal fun MyStickersScreen(gom: Gom, start: String?, backWords: String, back: () -> Unit, counted: (Int) -> Unit = {}) {
    val words = LocalWords.current
    val scope = rememberCoroutineScope()
    val editing = rememberSaveable { mutableStateOf(false) }
    val open = rememberSaveable { mutableStateOf<String?>(null) }
    val name = rememberSaveable(saver = TextFieldState.Saver) { TextFieldState() }
    var wanted by rememberSaveable { mutableStateOf(start) }
    val count by rememberUpdatedState(counted)
    val mine = remember(gom) { MyPacks(gom, scope, editing, open, name, { count }) }
    KeepSeen(gom, MY_PACKS) { mine.packs }
    LaunchedEffect(mine) {
        mine.load(wanted)
        if (mine.packs != null) wanted = null
    }
    // The pack asked about before it is deleted.
    var asking by rememberSaveable { mutableStateOf(false) }
    val leave = { if (mine.editing) mine.finish() else back() }
    BackHandler(enabled = mine.editing) { mine.finish() }
    val pack = mine.pack
    Box(Modifier.fillMaxSize()) {
        val title = when {
            !mine.editing -> words.settings.myStickers
            mine.open == null -> words.stickers.newTitle
            else -> pack?.name.orEmpty()
        }
        SettingsPage(title, leave, if (mine.editing) words.stickers.back else backWords) {
            // In a pack it is said under the pictures, where they are added.
            if (!mine.editing) Said(mine)
            val all = mine.packs
            when {
                all == null -> if (mine.failure == null) Hint(words.common.loading)
                mine.editing -> PackEditor(gom, mine, delete = { asking = true })
                else -> PackList(gom, mine, all)
            }
        }
        if (asking && mine.editing && pack != null) {
            Sheet(words.stickers.deletePack, { asking = false }) {
                Question(words.stickers.deleteTitle(pack.name), words.stickers.deleteEffect, words.stickers.deleteAct, words.common.cancel,
                    close = { asking = false }) {
                    asking = false
                    mine.delete(pack.id)
                }
            }
        }
    }
}

@Composable
private fun PackList(gom: Gom, mine: MyPacks, all: List<Pack>) {
    val words = LocalWords.current
    val made = all.filter { it.mine }
    val saved = all.filter { it.saved && !it.mine }
    val hidden = all.filter { it.standard && it.hidden && !it.mine }
    val most = mine.limits.number("stickerPacksPerPerson")
    val room = (most - made.size).coerceAtLeast(0)
    if (made.isEmpty() && saved.isEmpty() && hidden.isEmpty()) {
        BasicText(words.stickers.noneTitle, Modifier.fillMaxWidth().padding(top = 40.dp),
            style = style(LocalLook.current.pair.text, 16, FontWeight.Bold, TextAlign.Center))
        Hint(words.stickers.noneBody, centred = true)
        Button(words.stickers.makeNew) { mine.begin(null) }
        return
    }
    SectionTitle(words.stickers.mineHeading)
    for (pack in made) PackRow(gom, pack, words.stickers.count(pack.codes.size), words.stickers.packOpen(pack.name), { mine.begin(pack) })
    // With no limit heard from the server it is the server that refuses.
    Button(words.stickers.makeNew, enabled = most == 0 || room > 0) { mine.begin(null) }
    if (most > 0) Hint(words.stickers.canMake(room))
    if (saved.isNotEmpty()) SectionTitle(words.stickers.savedHeading)
    for (pack in saved) PackRow(gom, pack, words.stickers.byMaker(pack.maker ?: "…", pack.codes.size)) {
        SmallButton(words.stickers.unsave) { mine.unsave(pack.id) }
    }
    if (hidden.isNotEmpty()) SectionTitle(words.stickers.hiddenHeading)
    for (pack in hidden) PackRow(gom, pack, words.stickers.byMaker(pack.maker ?: "…", pack.codes.size)) {
        SmallButton(words.stickers.showAgain) { mine.showAgain(pack.id) }
    }
}

/** A pack in the list: its first sticker, its name and [line]; one that opens is called [called] by a screen reader. */
@Composable
private fun PackRow(gom: Gom, pack: Pack, line: String, called: String? = null, open: (() -> Unit)? = null, aside: (@Composable () -> Unit)? = null) {
    val look = LocalLook.current
    Row(
        Modifier.fillMaxWidth().heightIn(min = 56.dp).clip(RoundedCornerShape(12.dp)).background(look.colour(look.pair.surface))
            .then(if (open == null) Modifier else Modifier.clickable(role = Role.Button, onClickLabel = called, onClick = open))
            .padding(horizontal = 14.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        val face = pack.codes.firstOrNull()
        if (face == null) Box(Modifier.size(40.dp)) else StickerPicture(stickerArt(gom.stickers, face, 40.dp), 40.dp)
        Column(Modifier.weight(1f)) {
            BasicText(pack.name, style = style(look.pair.text, 16, FontWeight.SemiBold))
            BasicText(line, style = style(look.pair.muted, 14))
        }
        aside?.invoke()
    }
}

private val TILE = 72.dp
private val BETWEEN_TILES = 6.dp

/** Why the last thing was turned down, or that the pack needs its name. */
@Composable
private fun Said(mine: MyPacks) {
    val words = LocalWords.current
    ErrorBox(if (mine.nameFirst) words.stickers.nameFirst else mine.failure?.let { words.saySettings(it, mine.limits) })
}

@Composable
private fun PackEditor(gom: Gom, mine: MyPacks, delete: () -> Unit) {
    val words = LocalWords.current
    val look = LocalLook.current
    val resolver = LocalContext.current.applicationContext.contentResolver
    val pick = rememberPicturePicker { chosen -> mine.add(chosen, resolver::getType, resolver::openInputStream) }
    val codes = mine.pack?.codes.orEmpty()
    val most = mine.limits.number("stickersPerPack")
    Field(words.stickers.nameLabel, mine.name, ContentType.PersonFullName, KeyboardType.Text,
        most = mine.limits.number("stickerPackChars").takeIf { it > 0 })
    SectionTitle(words.stickers.stickersCount(codes.size, most))
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        // As many tiles as fit, sharing each row's width: widths worked out one by one can round up to a pixel too many.
        val across = ((maxWidth + BETWEEN_TILES) / (TILE + BETWEEN_TILES)).toInt().coerceAtLeast(1)
        // None stands for the tile that adds pictures.
        val tiles: List<String?> = if (most == 0 || codes.size < most) codes + null else codes
        Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(BETWEEN_TILES)) {
            for (row in tiles.chunked(across)) Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(BETWEEN_TILES)) {
                for (code in row) if (code != null) {
                    Box(Modifier.weight(1f).height(TILE)) {
                        Box(Modifier.align(Alignment.Center)) { StickerPicture(stickerArt(gom.stickers, code, 52.dp), 52.dp) }
                        // The whole 28 dp takes the press; the circle drawn in its corner is smaller, so that it hides less of the sticker.
                        Box(
                            Modifier.align(Alignment.TopEnd).size(28.dp)
                                .clickable(enabled = !mine.busy, role = Role.Button) { mine.remove(code) }
                                .semantics { contentDescription = words.stickers.removeOne },
                            contentAlignment = Alignment.TopEnd,
                        ) {
                            Box(Modifier.size(20.dp).clip(CircleShape).background(look.colour(look.pair.text)), contentAlignment = Alignment.Center) {
                                Icon(look.colour(look.pair.surface), "M7 7l10 10", "M17 7L7 17", size = 12.dp)
                            }
                        }
                    }
                } else {
                    val edge = look.colour(look.pair.border)
                    Column(
                        Modifier.weight(1f).height(TILE).alpha(if (mine.adding) 0.6f else 1f).clip(RoundedCornerShape(16.dp)).drawBehind {
                            val dash = PathEffect.dashPathEffect(floatArrayOf(6.dp.toPx(), 4.dp.toPx()))
                            drawRoundRect(edge, style = Stroke(4.dp.toPx(), pathEffect = dash), cornerRadius = CornerRadius(16.dp.toPx()))
                        }.clickable(enabled = !mine.adding && !mine.busy, role = Role.Button, onClick = pick),
                        horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center,
                    ) {
                        Icon(look.colour(look.pair.link), "M12 5v14", "M5 12h14", size = 20.dp)
                        BasicText(words.stickers.addPictures, style = style(look.pair.link, 12, FontWeight.SemiBold, TextAlign.Center), maxLines = 1)
                    }
                }
                repeat(across - row.size) { Spacer(Modifier.weight(1f)) }
            }
        }
    }
    Said(mine)
    Hint(words.stickers.told)
    Button(words.stickers.done, enabled = !mine.busy && !mine.adding) { mine.finish() }
    if (mine.open != null) Button(words.stickers.deletePack, secondary = true, enabled = !mine.busy && !mine.adding, tone = Colours.errText, act = delete)
}
