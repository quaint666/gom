package io.github.quaint666.gom.core.screens

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathFillType
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.github.quaint666.gom.core.R
import io.github.quaint666.gom.shared.Colours
import io.github.quaint666.gom.shared.Tone

// The pieces every screen before the chats is made of, drawn as the pages draw them (`Scripts/view/ui.tsx`, `Styles/10-base.css`).

/**
 * A screen's column: the folding gate, Gom's mark, [content], and [foot] at the bottom of the window when there is room. It scrolls,
 * so that no word is out of reach at any text size, with the keyboard up or the phone turned.
 */
@Composable
fun Door(foot: (@Composable ColumnScope.() -> Unit)? = null, centred: Boolean = false, content: @Composable ColumnScope.() -> Unit) {
    val look = LocalLook.current
    // While the keyboard is up the gate and the name stand aside, so that the button under the fields stays in view (UX-48).
    val typing = WindowInsets.ime.getBottom(LocalDensity.current) > 0
    BoxWithConstraints(Modifier.fillMaxSize().background(look.colour(look.pair.bg)).safeDrawingPadding().imePadding()) {
        val room = maxHeight
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()), horizontalAlignment = Alignment.CenterHorizontally) {
            Column(Modifier.widthIn(max = 440.dp).fillMaxWidth().heightIn(min = room), verticalArrangement = Arrangement.SpaceBetween) {
                if (!centred && !typing) Gate() else Spacer(Modifier.height(0.dp))
                Column(Modifier.fillMaxWidth().padding(horizontal = 18.dp, vertical = 20.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
                    if (!typing) Brand(Modifier.fillMaxWidth())
                    content()
                }
                if (foot == null) Spacer(Modifier.height(if (centred) 24.dp else 0.dp))
                else Column(Modifier.fillMaxWidth().padding(start = 18.dp, end = 18.dp, bottom = 16.dp), verticalArrangement = Arrangement.spacedBy(8.dp), content = foot)
            }
        }
    }
}

/** The iron folding gate across the top: decoration only (`wwwroot/gate.svg`). */
@Composable
internal fun Gate() {
    val look = LocalLook.current
    val tint = look.colour(look.pair.link)
    Canvas(Modifier.fillMaxWidth().height(44.dp).alpha(0.55f)) {
        val unit = size.height / 44f
        val stroke = 2f * unit
        var left = 0f
        while (left < size.width) {
            translate(left) {
                drawLine(tint, Offset(0f, 0f), Offset(0f, 44f * unit), stroke)
                drawLine(tint, Offset(0f, 4f * unit), Offset(28f * unit, 40f * unit), stroke)
                drawLine(tint, Offset(28f * unit, 4f * unit), Offset(0f, 40f * unit), stroke)
                drawCircle(tint, 2.5f * unit, Offset(14f * unit, 22f * unit))
            }
            left += 28f * unit
        }
    }
}

/** Gom's mark (`view/icons.tsx`): filled, its three dots holes. */
internal const val LOGO = "M24 18h52a12 12 0 0 1 12 12v32a12 12 0 0 1 -12 12H46L30 86V74h-6a12 12 0 0 1 -12 -12V30a12 12 0 0 1 12-12zM24 47a9 9 0 1 0 18 0a9 9 0 1 0 -18 0" +
    "zM46.5 48a7.5 7.5 0 1 0 15 0a7.5 7.5 0 1 0-15 0zM65 49a6 6 0 1 0 12 0a6 6 0 1 0-12 0z"

@Composable
internal fun Brand(modifier: Modifier = Modifier, mark: Dp = 34.dp) {
    val look = LocalLook.current
    Row(modifier, horizontalArrangement = Arrangement.spacedBy(10.dp, Alignment.CenterHorizontally), verticalAlignment = Alignment.CenterVertically) {
        Filled(look.colour(look.pair.link), LOGO, box = 100f, size = mark)
        BasicText("Gom", style = style(look.pair.text, 26, FontWeight.Bold))
    }
}

/** A filled picture of the pages, drawn in a [box]-unit square; what lies inside an inner outline is a hole. */
@Composable
internal fun Filled(tint: Color, shape: String, box: Float, size: Dp) {
    val path = remember(shape) { PathParser().parsePathString(shape).toPath().apply { fillType = PathFillType.EvenOdd } }
    Canvas(Modifier.size(size)) { scale(this.size.minDimension / box, pivot = Offset.Zero) { drawPath(path, tint) } }
}

/** An icon of the pages: strokes in a 24-unit square. An arc's two flags are written apart: Compose does not read them run together. */
@Composable
fun Icon(tint: Color, vararg strokes: String, size: Dp = 22.dp) {
    val paths = remember(strokes.toList()) { strokes.map { PathParser().parsePathString(it).toPath() } }
    Canvas(Modifier.size(size)) {
        scale(this.size.minDimension / 24f, pivot = Offset.Zero) {
            for (path in paths) drawPath(path, tint, style = Stroke(width = 1.8f, cap = StrokeCap.Round, join = StrokeJoin.Round))
        }
    }
}

/** The pages' typeface (`design/source/fonts`), in the three weights they use. */
private val Vietnam = FontFamily(
    Font(R.font.be_vietnam_pro_regular), Font(R.font.be_vietnam_pro_semibold, FontWeight.SemiBold), Font(R.font.be_vietnam_pro_bold, FontWeight.Bold),
)

@Composable
fun style(tone: Tone, size: Int, weight: FontWeight = FontWeight.Normal, align: TextAlign = TextAlign.Start) =
    TextStyle(color = LocalLook.current.colour(tone), fontSize = size.sp, fontWeight = weight, textAlign = align, fontFamily = Vietnam)

@Composable
fun Title(text: String) = BasicText(
    text, Modifier.fillMaxWidth().semantics { heading() },
    style = style(LocalLook.current.pair.text, 22, FontWeight.Bold, TextAlign.Center),
)

@Composable
fun Lead(text: String, centred: Boolean = false) = BasicText(
    text, Modifier.fillMaxWidth(), style = style(LocalLook.current.pair.muted, 15, align = if (centred) TextAlign.Center else TextAlign.Start),
)

@Composable
fun Hint(text: String, centred: Boolean = false) = BasicText(
    text, Modifier.fillMaxWidth(), style = style(LocalLook.current.pair.muted, 14, align = if (centred) TextAlign.Center else TextAlign.Start),
)

/** Whether the "no connection" bar is on the screen. */
val LocalBarShown = compositionLocalOf { false }

/** What went wrong, in words and with an icon, never by colour alone (UX-4); TalkBack says it when it appears. */
@Composable
fun ErrorBox(text: String?) {
    // While the bar says there is no connection, nothing else says it again (UX-39).
    if (text == null || LocalBarShown.current && text == LocalWords.current.errors.network) return
    val look = LocalLook.current
    val shape = RoundedCornerShape(8.dp)
    Row(
        Modifier.fillMaxWidth().clip(shape).background(look.colour(Colours.errBg)).border(1.dp, look.colour(Colours.errBorder), shape)
            .padding(horizontal = 12.dp, vertical = 10.dp).semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite },
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Icon(look.colour(Colours.errText), "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z", "M12 7.5v5.5M12 16.5h.01", size = 20.dp)
        BasicText(text, style = style(Colours.errText, 14))
    }
}

/** A tinted box of words (`.note`), with a heading where it has one. */
@Composable
fun Note(text: String, more: String? = null) {
    val look = LocalLook.current
    Column(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(8.dp)).background(look.colour(look.pair.tint)).padding(horizontal = 14.dp, vertical = 12.dp)
            .semantics(mergeDescendants = true) {},
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        BasicText(text, style = style(look.pair.tintText, 14, if (more == null) FontWeight.Normal else FontWeight.SemiBold))
        more?.let { BasicText(it, style = style(look.pair.tintText, 14)) }
    }
}

/** A button as the pages draw one (`.btn`): 48 high, the width of the column. [secondary]: outlined, on the surface. */
@Composable
fun Button(label: String, secondary: Boolean = false, enabled: Boolean = true, tone: Tone? = null, icon: Array<out String>? = null,
    act: () -> Unit) {
    val look = LocalLook.current
    val shape = RoundedCornerShape(8.dp)
    val fill = look.colour(if (secondary) look.pair.surface else look.pair.btn)
    val edge = if (secondary) look.colour(look.pair.border) else fill
    Box(
        Modifier.fillMaxWidth().heightIn(min = 48.dp).alpha(if (enabled) 1f else 0.6f).clip(shape).background(fill).border(1.dp, edge, shape)
            .clickable(enabled = enabled, role = Role.Button, onClick = act).padding(horizontal = 16.dp, vertical = 8.dp),
        contentAlignment = Alignment.Center,
    ) {
        val ink = tone ?: if (secondary) look.pair.text else Colours.onBtn
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            icon?.let { Icon(look.colour(ink), *it, size = 18.dp) }
            BasicText(label, style = style(ink, 16, FontWeight.SemiBold, TextAlign.Center))
        }
    }
}

/** Words that can be tapped, underlined as a link; 44 high. */
@Composable
fun LinkWords(label: String, modifier: Modifier = Modifier, strong: Boolean = false, act: () -> Unit) {
    val weight = if (strong) FontWeight.SemiBold else FontWeight.Normal
    Box(modifier.heightIn(min = 44.dp).clickable(role = Role.Button, onClick = act).padding(horizontal = 6.dp), contentAlignment = Alignment.Center) {
        BasicText(label, style = style(LocalLook.current.pair.link, 14, weight).copy(textDecoration = TextDecoration.Underline))
    }
}

/** The languages Gom speaks, by their own names (`say.ts`). */
private val LANGUAGES = listOf("vi" to "Tiếng Việt", "en" to "English")

/** The language choice at the foot of the screens before sign-in (ACC-24): the same switch as the pages'. */
@Composable
fun LanguageChoice(current: String, choose: (String) -> Unit) {
    val look = LocalLook.current
    Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
        Row(Modifier.widthIn(max = 240.dp).fillMaxWidth().clip(CircleShape).background(look.colour(look.pair.tint)).padding(4.dp).selectableGroup()) {
            for ((code, name) in LANGUAGES) {
                val chosen = code == current
                Box(
                    Modifier.weight(1f).heightIn(min = 44.dp).clip(CircleShape).background(if (chosen) look.colour(look.pair.btn) else Color.Transparent)
                        .selectable(selected = chosen, role = Role.RadioButton) { choose(code) },
                    contentAlignment = Alignment.Center,
                ) { BasicText(name, style = style(if (chosen) Colours.onBtn else look.pair.muted, 14, FontWeight.SemiBold, TextAlign.Center)) }
            }
        }
    }
}

/** Words between two lines (`.rule`). */
@Composable
internal fun Ruled(words: String) {
    val look = LocalLook.current
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.weight(1f).height(1.dp).background(look.colour(look.pair.border)))
        BasicText(words, style = style(look.pair.muted, 14))
        Box(Modifier.weight(1f).height(1.dp).background(look.colour(look.pair.border)))
    }
}
