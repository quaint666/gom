package io.github.quaint666.gom.core.screens

import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.State
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.SnapshotStateList
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import io.github.quaint666.gom.shared.Colours
import io.github.quaint666.gom.shared.Tone

// A menu as the phone shows one (`.menu`), and what stands in it: the chat list's and a message's.

/** As the pages' `.scrim` and `.menu` (50-motion.css). */
private const val SHADE_MS = 150
private const val RISE_MS = 200
private const val FALL_MS = 180

/** Between the blocks of a card or question, and at its sides: chosen by H by sight (2026-12-30). A menu's rows touch. */
private val BETWEEN = 12.dp
private val SIDES = 16.dp

/** Where the sheets opened below are drawn, when that is not where they were opened from. */
private val LocalSheets = staticCompositionLocalOf<SnapshotStateList<State<@Composable () -> Unit>>?> { null }

/** Puts the sheet it stands in away as a press on the shade does, sliding it out first; null outside a sheet. */
internal val LocalDismiss = staticCompositionLocalOf<(() -> Unit)?> { null }

/** A sheet opened anywhere in [content] is drawn over all of it, the tabs at the foot included (UX-32). */
@Composable
internal fun SheetsOver(content: @Composable () -> Unit) {
    val sheets = remember { mutableStateListOf<State<@Composable () -> Unit>>() }
    Box(Modifier.fillMaxSize()) {
        CompositionLocalProvider(LocalSheets provides sheets, content = content)
        for (sheet in sheets) key(sheet) { sheet.value() }
    }
}

/**
 * A sheet at the foot, over a shade, named [title] for TalkBack. A press outside it or Back closes it. It rises a little as
 * the shade fades in, and slides down as it is put away (UX-29).
 */
@Composable
fun Sheet(title: String, close: () -> Unit, menu: Boolean = false, content: @Composable ColumnScope.() -> Unit) {
    val sheets = LocalSheets.current
    if (sheets == null) {
        Drawn(title, close, menu, content)
        return
    }
    val drawn = rememberUpdatedState<@Composable () -> Unit> { Drawn(title, close, menu, content) }
    DisposableEffect(sheets) {
        sheets.add(drawn)
        onDispose { sheets.remove(drawn) }
    }
}

@Composable
private fun Drawn(title: String, close: () -> Unit, menu: Boolean, content: @Composable ColumnScope.() -> Unit) {
    val words = LocalWords.current
    val look = LocalLook.current
    var leaving by remember { mutableStateOf(false) }
    // How far it has gone out: 0 in place, 1 gone.
    val away = remember { Animatable(0f) }
    val closed by rememberUpdatedState(close)
    val dismiss = remember { { leaving = true } }
    LaunchedEffect(leaving) {
        if (!leaving) return@LaunchedEffect
        away.animateTo(1f, tween(FALL_MS))
        closed()
        // Still here two frames on, so whoever opened it keeps it: it comes back rather than lie unseen over the screen.
        repeat(2) { withFrameNanos {} }
        away.snapTo(0f)
        leaving = false
    }
    BackHandler { dismiss() }
    Box(Modifier.fillMaxSize()) {
        // The shade: a press on it closes, and TalkBack finds it by its name.
        Box(Modifier.fillMaxSize().comesIn(true, SHADE_MS).graphicsLayer { alpha = 1f - away.value }.background(look.colour(Colours.scrim))
            .clickable(remember { MutableInteractionSource() }, indication = null, onClickLabel = words.common.close, onClick = dismiss)
            .semantics { contentDescription = words.common.close })
        Column(
            Modifier.align(Alignment.BottomCenter).fillMaxWidth().comesIn(true, RISE_MS, from = 24.dp)
                .graphicsLayer { translationY = away.value * size.height }.clip(RoundedCornerShape(topStart = 16.dp, topEnd = 16.dp))
                .background(look.colour(look.pair.surface)).clickable(remember { MutableInteractionSource() }, indication = null) {}
                .windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Bottom + WindowInsetsSides.Horizontal))
                .verticalScroll(rememberScrollState()).padding(horizontal = SIDES, vertical = 8.dp).semantics { paneTitle = title },
            verticalArrangement = Arrangement.spacedBy(if (menu) 0.dp else BETWEEN),
        ) {
            Box(Modifier.align(Alignment.CenterHorizontally).padding(bottom = if (menu) 8.dp else 0.dp).size(width = 32.dp, height = 4.dp).clip(RoundedCornerShape(2.dp))
                .background(look.colour(look.pair.border)))
            CompositionLocalProvider(LocalDismiss provides dismiss) { content() }
        }
    }
}

/** What a menu asks before something that cannot be taken back (UX-10). */
@Composable
internal fun Question(question: String, note: String?, yes: String, no: String, close: () -> Unit, confirmed: () -> Unit) {
    Column(Modifier.padding(vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(BETWEEN)) {
        BasicText(question, style = style(LocalLook.current.pair.text, 16, FontWeight.SemiBold))
        note?.let { Hint(it) }
        DangerButton(yes, solid = true, act = confirmed)
        Button(no, secondary = true, act = close)
    }
}

@Composable
internal fun Divider() {
    val look = LocalLook.current
    Box(Modifier.fillMaxWidth().padding(vertical = 4.dp).heightIn(min = 1.dp).background(look.colour(look.pair.border)))
}

/** A choice with no icon, its action given in place. */
@Composable
internal fun Choice(label: String, act: () -> Unit) = Choice(label, null, null, act)

@Composable
internal fun Choice(label: String, icon: Array<out String>? = null, danger: Tone? = null, act: () -> Unit) {
    val look = LocalLook.current
    Row(Modifier.fillMaxWidth().heightIn(min = 56.dp).clip(RoundedCornerShape(8.dp)).clickable(role = Role.Button, onClick = act)
        .padding(horizontal = 8.dp, vertical = 8.dp), horizontalArrangement = Arrangement.spacedBy(16.dp), verticalAlignment = Alignment.CenterVertically) {
        // The picture is only for the eye: the words beside it say what the row does.
        icon?.let { Icon(look.colour(danger ?: look.pair.link), *it) }
        BasicText(label, style = style(danger ?: look.pair.text, 16))
    }
}

/** Buttons beside each other, each as wide as its words, as the pages' `.pcard-actions`; [end] puts them at the right (`.gd-foot`). */
@Composable
internal fun ButtonRow(end: Boolean = false, content: @Composable () -> Unit) = FlowRow(
    Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp, if (end) Alignment.End else Alignment.CenterHorizontally),
    verticalArrangement = Arrangement.spacedBy(8.dp),
) { content() }

/** A button of a [ButtonRow]. */
@Composable
internal fun Fit(button: @Composable () -> Unit) = Box(Modifier.width(IntrinsicSize.Max)) { button() }

/** A question in the place of the buttons it came from (the pages' `.ask`): the answer that does it, then the way out. */
@Composable
internal fun Ask(question: String, note: String?, yes: String, no: String, back: () -> Unit, danger: Boolean = false, confirmed: () -> Unit) {
    Column(Modifier.padding(vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(BETWEEN)) {
        BasicText(question, style = style(LocalLook.current.pair.text, 16, FontWeight.SemiBold))
        note?.let { Hint(it) }
        ButtonRow {
            Fit { if (danger) DangerButton(yes, solid = true, act = confirmed) else Button(yes, act = confirmed) }
            Fit { Button(no, secondary = true, act = back) }
        }
    }
}

/** A choice with what it does under its name (`.mi.two`). */
@Composable
internal fun Explained(label: String, note: String, icon: Array<out String>, danger: Tone? = null, act: () -> Unit) {
    val look = LocalLook.current
    Row(Modifier.fillMaxWidth().heightIn(min = 56.dp).clip(RoundedCornerShape(8.dp)).clickable(role = Role.Button, onClick = act)
        .padding(horizontal = 8.dp, vertical = 8.dp), horizontalArrangement = Arrangement.spacedBy(16.dp), verticalAlignment = Alignment.CenterVertically) {
        Icon(look.colour(danger ?: look.pair.link), *icon)
        Column {
            BasicText(label, style = style(danger ?: look.pair.text, 16))
            BasicText(note, style = style(look.pair.muted, 13))
        }
    }
}
