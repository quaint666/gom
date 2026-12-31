package io.github.quaint666.gom.core.screens

import android.graphics.Matrix
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.ImageShader
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.ShaderBrush
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.TileMode
import androidx.compose.ui.graphics.asAndroidPath
import androidx.compose.ui.graphics.drawscope.CanvasDrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.disabled
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.progressBarRangeInfo
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.setProgress
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import io.github.quaint666.gom.core.Doors
import io.github.quaint666.gom.core.say
import io.github.quaint666.gom.shared.Colours
import io.github.quaint666.gom.shared.Lists
import io.github.quaint666.gom.shared.Patterns
import io.github.quaint666.gom.shared.Words
import kotlin.math.roundToInt

/** The names are the pages' words; a code they do not have reads as the first, which is what is drawn then (SET-4). */
internal fun paletteName(words: Words, code: String?): String = with(words.settings.palettes) {
    when (code) {
        "la" -> la
        "troi" -> troi
        "man" -> man
        "nghe" -> nghe
        "son" -> son
        else -> ngoc
    }
}

internal fun patternName(words: Words, code: String?): String = with(words.settings.patterns) {
    when (code) {
        "men" -> men
        "tiles" -> tiles
        "terrazzo" -> terrazzo
        "chanh" -> chanh
        "nonla" -> nonla
        "banhchung" -> banhchung
        "drum" -> drum
        "lotus" -> lotus
        "blossom" -> blossom
        "dao" -> dao
        "rice" -> rice
        "lixi" -> lixi
        else -> plain
    }
}

/** Light or dark for this device, the account's colour pair and background, and the language (SET-4, SET-5, ACC-14). */
@Composable
internal fun AppearancePart(data: SettingsData, back: () -> Unit) {
    val words = LocalWords.current
    val appearance = LocalAppearance.current
    val look = LocalLook.current
    val language = LocalLanguage.current
    val sending = rememberSending()
    val shade = appearance.shade
    val palette = appearance.palette?.takeIf { it in Lists.palettes } ?: Lists.palettes.first()
    val pattern = appearance.pattern?.takeIf { it in Lists.patterns } ?: Lists.patterns.first()

    /** Drawn at once, saved with the account, and put back with the reason if the server says no (UX-14). */
    fun choose(next: String, before: String, draw: (String) -> Unit, save: () -> Doors.Answered) {
        if (sending.busy || next == before) return
        draw(next)
        sending.send(save, stay = true, refused = { draw(before); false }) {}
    }

    var picking by rememberSaveable { mutableStateOf(false) }
    Box(Modifier.fillMaxSize()) {
    SettingsPage(words.settings.appearanceAndLanguage, back) {
        if (!picking) ErrorBox(sending.failure?.let { words.say(it) })
        SectionTitle(words.settings.schemeHeading)
        Segments(
            listOf<Pair<String?, String>>(null to words.settings.schemeSystem, "light" to words.settings.schemeLight, "dark" to words.settings.schemeDark),
            shade.scheme,
        ) { appearance.draw(shade.copy(scheme = it)) }
        DepthSlider(words.settings.darkDepth, shade.lift, enabled = !shade.black) { appearance.draw(shade.copy(lift = it)) }
        Hint(words.settings.darkDepthNote)
        Box(Modifier.fillMaxWidth().clip(CARD_SHAPE).background(look.colour(look.pair.surface))
            .border(1.dp, look.colour(look.pair.border), CARD_SHAPE).padding(horizontal = 14.dp)) {
            Toggle(words.settings.black, shade.black) { appearance.draw(shade.copy(black = it)) }
        }
        Hint(words.settings.blackNote)

        SectionTitle(words.chat.look)
        LookRow(palette, pattern) { picking = true }

        SectionTitle(words.settings.language)
        Segments(listOf("vi" to "Tiếng Việt", "en" to "English"), language) { chosen ->
            // Nothing changes until the server has it: the language is every device's.
            if (chosen != language) sending.send({ data.api.language(chosen) }, stay = true) { appearance.speak(chosen) }
        }
    }
    // Each choice is drawn and saved as it is made, so the button only closes.
    if (picking) Sheet(words.chat.look, { picking = false }) {
        LookTitle(words.chat.look) { picking = false }
        ErrorBox(sending.failure?.let { words.say(it) })
        LookPicker(palette, pattern, palette, pattern, null,
            onPalette = { code -> code?.let { choose(it, palette, appearance::paint) { data.api.palette(it) } } },
            onPattern = { code -> code?.let { choose(it, pattern, appearance::background) { data.api.pattern(it) } } })
        Button(words.chat.lookDone) { picking = false }
    }
    }
}

private val CARD_SHAPE = RoundedCornerShape(16.dp)

/** The colour and background chosen, as one row that opens the choice. */
@Composable
private fun LookRow(palette: String, pattern: String, open: () -> Unit) {
    val words = LocalWords.current
    val look = LocalLook.current
    Row(
        Modifier.fillMaxWidth().heightIn(min = 64.dp).clip(CARD_SHAPE).background(look.colour(look.pair.surface))
            .border(1.dp, look.colour(look.pair.border), CARD_SHAPE).clickable(role = Role.Button, onClick = open).padding(horizontal = 12.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Box(Modifier.size(34.dp).clip(CircleShape).background(look.colour(look.pair.btn)))
        Box(Modifier.size(34.dp).clip(RoundedCornerShape(8.dp)).background(look.colour(look.pair.wall))
            .border(1.dp, look.colour(look.pair.border), RoundedCornerShape(8.dp))) {
            PatternDrawing(pattern, look.colour(look.pair.pat), zoom = 0.4f, Modifier.fillMaxSize())
        }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            BasicText(paletteName(words, palette), style = style(look.pair.text, 16, FontWeight.SemiBold))
            BasicText(patternName(words, pattern), style = style(look.pair.muted, 13))
        }
        Icon(look.colour(look.pair.muted), "M9 5l7 7-7 7", size = 18.dp)
    }
}

/** The choice's heading, with the way out beside it. */
@Composable
internal fun LookTitle(title: String, close: () -> Unit) {
    val words = LocalWords.current
    val look = LocalLook.current
    // In a sheet the ✕ puts it away as the shade does, sliding out.
    val out = LocalDismiss.current ?: close
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        BasicText(title, Modifier.weight(1f).semantics { heading() }, style = style(look.pair.text, 18, FontWeight.Bold))
        Box(Modifier.size(44.dp).clip(CircleShape).clickable(role = Role.Button, onClick = out)
            .semantics { contentDescription = words.common.close }, contentAlignment = Alignment.Center) {
            Icon(look.colour(look.pair.text), "M6 6l12 12M18 6L6 18", size = 20.dp)
        }
    }
}

/**
 * Colour and background, chosen by sight as the pages draw it: a preview in the choice, two tabs, the open tab's dots or tiles,
 * and the names of what is chosen. With [each], a first dot and tile of that name stand for none chosen (SET-7).
 */
@Composable
internal fun LookPicker(palette: String?, pattern: String?, shownPalette: String?, shownPattern: String, each: String?, note: Boolean = each == null,
    onPalette: (String?) -> Unit, onPattern: (String?) -> Unit) {
    val words = LocalWords.current
    var backgrounds by rememberSaveable { mutableStateOf(false) }
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        CompositionLocalProvider(LocalLook provides lookFor(shownPalette)) { Preview(shownPattern) }
        LookTabs(listOf(false to words.chat.lookColour, true to words.chat.lookPattern), backgrounds) { backgrounds = it }
        if (note) Hint(if (backgrounds) words.settings.patternNote else words.settings.paletteNote)
        if (backgrounds) PatternTiles(pattern, each, shownPattern, onPattern) else PaletteDots(palette, each, onPalette)
        // The names, the colour's in bold; one that says the same for both is said once.
        val colourName = palette?.let { paletteName(words, it) } ?: each.orEmpty()
        val backName = pattern?.let { patternName(words, it) } ?: each.orEmpty()
        val look = LocalLook.current
        BasicText(buildAnnotatedString {
            withStyle(SpanStyle(fontWeight = FontWeight.Bold, color = look.colour(look.pair.text))) { append(colourName) }
            if (backName != colourName) append(" · $backName")
        }, style = style(look.pair.muted, 14))
    }
}

/** The two groups of choices, the open one raised out of the tinted strip as a tab. */
@Composable
private fun LookTabs(tabs: List<Pair<Boolean, String>>, current: Boolean, choose: (Boolean) -> Unit) {
    val look = LocalLook.current
    Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)).background(look.colour(look.pair.tint)).padding(4.dp).selectableGroup(),
        horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        for ((value, label) in tabs) {
            val chosen = value == current
            Box(Modifier.weight(1f).heightIn(min = 40.dp).clip(RoundedCornerShape(8.dp))
                .background(if (chosen) look.colour(look.pair.surface) else Color.Transparent)
                .selectable(selected = chosen, role = Role.Tab) { choose(value) }, contentAlignment = Alignment.Center) {
                BasicText(label, style = style(if (chosen) look.pair.text else look.pair.tintText, 15, FontWeight.SemiBold))
            }
        }
    }
}

/** The colour pairs as dots, [chosen] ringed. With [each], a first dot of that name stands for none chosen (SET-7). */
@Composable
internal fun PaletteDots(chosen: String?, each: String? = null, choose: (String?) -> Unit) {
    val words = LocalWords.current
    val look = LocalLook.current
    val codes: List<String?> = if (each == null) Lists.palettes else listOf<String?>(null) + Lists.palettes
    Columns(codes, DOT_COLUMNS) { code ->
        val name = if (code == null) each.orEmpty() else paletteName(words, code)
        Box(
            Modifier.size(48.dp).clip(CircleShape).border(2.dp, if (code == chosen) look.colour(look.pair.text) else Color.Transparent, CircleShape)
                .selectable(selected = code == chosen, role = Role.RadioButton) { choose(code) }
                .semantics { contentDescription = name }.padding(6.dp),
        ) {
            val inside = Modifier.fillMaxSize().clip(CircleShape)
            val dashes = look.colour(look.pair.edge)
            if (code == null) Box(inside.drawBehind {
                drawCircle(dashes, style = Stroke(2.dp.toPx(), pathEffect = PathEffect.dashPathEffect(floatArrayOf(5.dp.toPx(), 4.dp.toPx()))))
            })
            else Box(inside.background(lookFor(code).let { it.colour(it.pair.btn) }))
        }
    }
}

/** The backgrounds as tiles. With [each], a first tile of that name stands for none chosen and draws [eachDraws], your own. */
@Composable
internal fun PatternTiles(chosen: String?, each: String? = null, eachDraws: String = Lists.patterns.first(), choose: (String?) -> Unit) {
    val words = LocalWords.current
    val look = LocalLook.current
    val codes: List<String?> = if (each == null) Lists.patterns else listOf<String?>(null) + Lists.patterns
    Columns(codes, TILE_COLUMNS) { code ->
        val name = if (code == null) each.orEmpty() else patternName(words, code)
        val shape = RoundedCornerShape(8.dp)
        Box(
            Modifier.fillMaxWidth().aspectRatio(1f).clip(shape).background(look.colour(look.pair.wall))
                .border(if (code == chosen) 2.dp else 1.dp, look.colour(if (code == chosen) look.pair.btn else look.pair.border), shape)
                .selectable(selected = code == chosen, role = Role.RadioButton) { choose(code) }.semantics { contentDescription = name },
        ) { PatternDrawing(code ?: eachDraws, look.colour(look.pair.pat), zoom = 0.6f, Modifier.fillMaxSize()) }
    }
}

/** A short stretch of a conversation in the choice. */
@Composable
internal fun Preview(pattern: String) {
    val words = LocalWords.current
    val look = LocalLook.current
    val shape = RoundedCornerShape(12.dp)
    Box(Modifier.fillMaxWidth().height(120.dp).clip(shape).background(look.colour(look.pair.wall)).border(1.dp, look.colour(look.pair.border), shape)) {
        PatternDrawing(pattern, look.colour(look.pair.pat), zoom = 1f, Modifier.fillMaxSize())
        Column(Modifier.fillMaxSize().padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterVertically)) {
            Bubble(words.chat.lookThem, mine = false)
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) { Bubble(words.chat.lookMe, mine = true) }
        }
    }
}

@Composable
private fun Bubble(text: String, mine: Boolean) {
    val look = LocalLook.current
    BasicText(
        text,
        Modifier.clip(RoundedCornerShape(14.dp)).background(look.colour(if (mine) look.pair.out else look.pair.surface))
            .padding(horizontal = 12.dp, vertical = 8.dp),
        style = style(if (mine) Colours.onBtn else look.pair.text, 14),
    )
}

/** The pages' background [code], its tiles repeated in one colour; "plain" draws nothing. */
@Composable
internal fun PatternDrawing(code: String, tint: Color, zoom: Float, modifier: Modifier = Modifier) {
    val tile = Patterns.tiles[code] ?: return
    val shapes = remember(code) {
        tile.shapes.map { shape ->
            val path = PathParser().parsePathString(shape.path).toPath()
            path.asAndroidPath().transform(Matrix().apply { setValues(shape.matrix) })
            path to shape
        }
    }
    // One tile is drawn into an image and the screen is filled with it in a single step: drawn shape by shape on every frame, the
    // close patterns (men, tiles, chanh) made scrolling a chat stutter. The image is kept while the screen only changes its size,
    // as it does on every frame the keyboard slides.
    val density = LocalDensity.current
    val direction = LocalLayoutDirection.current
    val side = with(density) { (tile.size * 1.dp.toPx() * zoom).roundToInt() }.coerceAtLeast(1)
    val repeated = remember(code, tint, side) {
        val image = ImageBitmap(side, side)
        CanvasDrawScope().draw(density, direction, androidx.compose.ui.graphics.Canvas(image), Size(side.toFloat(), side.toFloat())) {
            scale(side / tile.size, pivot = Offset.Zero) {
                for ((path, shape) in shapes) {
                    if (shape.fill) drawPath(path, tint)
                    if (shape.stroke > 0f) drawPath(path, tint, style = Stroke(shape.stroke, cap = StrokeCap.Round, join = StrokeJoin.Round))
                }
            }
        }
        ShaderBrush(ImageShader(image, TileMode.Repeated, TileMode.Repeated))
    }
    Box(modifier.drawBehind { drawRect(repeated) })
}

/** How deep dark is, from [Lists.LIFT_MIN] to [Lists.LIFT_MAX]: dragged, tapped, or set by a screen reader. */
@Composable
private fun DepthSlider(name: String, value: Int, enabled: Boolean, set: (Int) -> Unit) {
    val look = LocalLook.current
    val words = LocalWords.current
    val to by rememberUpdatedState(set)
    val span = (Lists.LIFT_MAX - Lists.LIFT_MIN).toFloat()
    fun at(x: Float, width: Int) = (Lists.LIFT_MIN + (x / width).coerceIn(0f, 1f) * span).roundToInt()
    Column(Modifier.fillMaxWidth().alpha(if (enabled) 1f else 0.5f)) {
        BasicText(name, style = style(look.pair.text, 14))
        Canvas(
            Modifier.fillMaxWidth().height(40.dp)
                .pointerInput(enabled) { if (enabled) detectTapGestures { to(at(it.x, size.width)) } }
                .pointerInput(enabled) { if (enabled) detectHorizontalDragGestures { change, _ -> to(at(change.position.x, size.width)) } }
                .semantics {
                    contentDescription = name
                    progressBarRangeInfo = ProgressBarRangeInfo(value.toFloat(), Lists.LIFT_MIN.toFloat()..Lists.LIFT_MAX.toFloat())
                    if (enabled) setProgress { to(it.roundToInt().coerceIn(Lists.LIFT_MIN, Lists.LIFT_MAX)); true } else disabled()
                },
        ) {
            val middle = size.height / 2
            val x = (value - Lists.LIFT_MIN) / span * size.width
            drawLine(look.colour(look.pair.border), Offset(0f, middle), Offset(size.width, middle), 6.dp.toPx(), StrokeCap.Round)
            drawCircle(look.colour(look.pair.btn), 12.dp.toPx(), Offset(x.coerceIn(12.dp.toPx(), size.width - 12.dp.toPx()), middle))
        }
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            BasicText(words.settings.darkDeeper, style = style(look.pair.muted, 13))
            BasicText(words.settings.darkLighter, style = style(look.pair.muted, 13))
        }
    }
}

private const val TILE_COLUMNS = 5
private const val DOT_COLUMNS = 6

/** [items] in rows of [across] equal columns, the whole width theirs. */
@Composable
private fun <T> Columns(items: List<T>, across: Int, item: @Composable (T) -> Unit) {
    Column(Modifier.fillMaxWidth().selectableGroup(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        for (row in items.chunked(across)) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                for (one in row) Box(Modifier.weight(1f), contentAlignment = Alignment.Center) { item(one) }
                repeat(across - row.size) { Box(Modifier.weight(1f)) }
            }
        }
    }
}
