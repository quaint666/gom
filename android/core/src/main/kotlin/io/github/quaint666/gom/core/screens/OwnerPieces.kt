package io.github.quaint666.gom.core.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import io.github.quaint666.gom.shared.Colours

// The pieces of the owner's pages as the web draws them (Styles/10 and 40): cards with an edge, lists of rows in one card,
// small buttons, the "⋮" of a row, and a choice that opens in a sheet.

private val CARD = RoundedCornerShape(16.dp)
private val BOX = RoundedCornerShape(8.dp)

/** `.card`: a surface with an edge. */
@Composable
internal fun OwnerCard(content: @Composable ColumnScope.() -> Unit) {
    val look = LocalLook.current
    Column(
        Modifier.fillMaxWidth().clip(CARD).background(look.colour(look.pair.surface)).border(1.dp, look.colour(look.pair.border), CARD)
            .padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp), content = content,
    )
}

/** `.li`: a row of a [NavGroup], its words on the left and what can be done with it on the right. */
@Composable
internal fun ListRow(more: @Composable RowScope.() -> Unit = {}, words: @Composable ColumnScope.() -> Unit) {
    val look = LocalLook.current
    Row(
        Modifier.fillMaxWidth().background(look.colour(look.pair.surface)).heightIn(min = 64.dp).padding(horizontal = 14.dp, vertical = 8.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f), content = words)
        more()
    }
}

/** A row's name, with a tag after it where it has one. */
@Composable
internal fun RowName(name: String, tag: String? = null) {
    Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
        BasicText(name, Modifier.weight(1f, fill = false), style = style(LocalLook.current.pair.text, 16, FontWeight.SemiBold))
        tag?.let { Tag(it) }
    }
}

@Composable
internal fun Small(text: String) = BasicText(text, style = style(LocalLook.current.pair.muted, 13))

/** `.tag`: a word in a thin frame. */
@Composable
internal fun Tag(text: String) {
    val look = LocalLook.current
    BasicText(text, Modifier.border(1.dp, look.colour(look.pair.border), BOX).padding(horizontal = 6.dp),
        style = style(look.pair.muted, 13, FontWeight.SemiBold))
}

/** The label over a field that is not typed in. */
@Composable
internal fun Label(text: String) = BasicText(text, style = style(LocalLook.current.pair.text, 14, FontWeight.SemiBold))

/** The "⋮" at the end of a row, named for a screen reader (UX-19). */
@Composable
internal fun Dots(name: String, act: () -> Unit) {
    val look = LocalLook.current
    Box(
        Modifier.size(48.dp).clip(CircleShape).clickable(role = Role.Button, onClick = act).semantics { contentDescription = name },
        contentAlignment = Alignment.Center,
    ) { Icon(look.colour(look.pair.muted), "M12 5.5h.01", "M12 12h.01", "M12 18.5h.01") }
}

/** `.btn.small`: only as wide as its words. */
@Composable
internal fun SmallAct(label: String, primary: Boolean = false, danger: Boolean = false, enabled: Boolean = true, act: () -> Unit) {
    val look = LocalLook.current
    Box(
        Modifier.heightIn(min = 44.dp).widthIn(min = 64.dp).alpha(if (enabled) 1f else 0.6f).clip(BOX)
            .background(look.colour(when { primary -> look.pair.btn; danger -> Colours.danger; else -> look.pair.surface }))
            .border(1.dp, look.colour(when { primary -> look.pair.btn; danger -> Colours.danger; else -> look.pair.border }), BOX)
            .clickable(enabled = enabled, role = Role.Button, onClick = act).padding(horizontal = 14.dp),
        contentAlignment = Alignment.Center,
    ) {
        BasicText(label, style = style(when { primary -> Colours.onBtn; danger -> Colours.onDanger; else -> look.pair.text }, 14,
            FontWeight.SemiBold, TextAlign.Center))
    }
}

/**
 * A box as a field's, pressed rather than typed in: what is chosen, and a picture that says it opens. [name] is read in place
 * of the picture, so the box is known by its label.
 */
@Composable
internal fun PressBox(name: String, value: String, chosen: Boolean, vararg picture: String, act: () -> Unit) {
    val look = LocalLook.current
    Row(
        Modifier.fillMaxWidth().heightIn(min = 48.dp).clip(BOX).background(look.colour(look.pair.surface))
            .border(1.dp, look.colour(look.pair.edge), BOX).clickable(role = Role.Button, onClick = act)
            .semantics { contentDescription = name }.padding(horizontal = 14.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically,
    ) {
        BasicText(value, Modifier.weight(1f), style = style(if (chosen) look.pair.text else look.pair.muted, 16), maxLines = 1,
            overflow = TextOverflow.Ellipsis)
        Icon(look.colour(look.pair.muted), *picture, size = 16.dp)
    }
}

/** `.pick-row`: its choices open in a [ChoiceSheet]. */
@Composable
internal fun PickRow(label: String, value: String, open: () -> Unit) {
    Label(label)
    PressBox(label, value, chosen = true, "M9 5l7 7-7 7", act = open)
}

/** The choices of a [PickRow], the chosen one filled. It stands beside a page, not inside what scrolls. */
@Composable
internal fun <T> ChoiceSheet(title: String, options: List<Pair<T, String>>, current: T, close: () -> Unit, choose: (T) -> Unit) {
    val look = LocalLook.current
    Sheet(title, close) {
        Column(Modifier.fillMaxWidth().selectableGroup()) {
            for ((value, name) in options) {
                val on = value == current
                BasicText(
                    name,
                    Modifier.fillMaxWidth().heightIn(min = 48.dp).clip(BOX).background(look.colour(if (on) look.pair.btn else look.pair.surface))
                        .selectable(selected = on, role = Role.RadioButton) { choose(value); close() }
                        .padding(horizontal = 14.dp, vertical = 12.dp),
                    style = style(if (on) Colours.onBtn else look.pair.text, 16, if (on) FontWeight.SemiBold else FontWeight.Normal),
                )
            }
        }
    }
}

/** `.fold`: a list that starts folded, its title and count in view. */
@Composable
internal fun Fold(title: String, open: Boolean, turn: () -> Unit) {
    val look = LocalLook.current
    Row(
        Modifier.fillMaxWidth().heightIn(min = 44.dp).clip(BOX).clickable(role = Role.Button, onClick = turn),
        horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(look.colour(look.pair.muted), if (open) "M5 9l7 7 7-7" else "M9 5l7 7-7 7", size = 18.dp)
        BasicText(title, style = style(look.pair.muted, 16, FontWeight.SemiBold))
    }
}

/** A switch in a box of its own (`.pick` with a tick on the web, drawn as the app's switch). */
@Composable
internal fun BoxedToggle(sentence: String, on: Boolean, set: (Boolean) -> Unit) {
    val look = LocalLook.current
    Box(
        Modifier.fillMaxWidth().clip(CARD).border(1.dp, look.colour(look.pair.border), CARD).padding(horizontal = 14.dp),
    ) { Toggle(sentence, on, set) }
}

/** `.tabs`: two views of one list, the chosen one raised. */
@Composable
internal fun <T> ViewTabs(options: List<Pair<T, String>>, current: T, choose: (T) -> Unit) {
    val look = LocalLook.current
    Row(
        Modifier.fillMaxWidth().clip(CARD).background(look.colour(look.pair.tint)).padding(4.dp).selectableGroup(),
        horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        for ((value, name) in options) {
            val on = value == current
            Box(
                Modifier.weight(1f).heightIn(min = 40.dp).clip(BOX)
                    .background(look.colour(if (on) look.pair.surface else look.pair.tint))
                    .selectable(selected = on, role = Role.Tab) { choose(value) },
                contentAlignment = Alignment.Center,
            ) { BasicText(name, style = style(if (on) look.pair.text else look.pair.tintText, 15, FontWeight.SemiBold)) }
        }
    }
}

/** A row that opens what is under it (`.pack-head`): its name and line, and a chevron that turns. */
@Composable
internal fun FoldRow(title: String, line: String, open: Boolean, turn: () -> Unit) {
    val look = LocalLook.current
    Row(
        Modifier.fillMaxWidth().background(look.colour(look.pair.surface)).clickable(role = Role.Button, onClick = turn)
            .heightIn(min = 64.dp).padding(horizontal = 14.dp, vertical = 8.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            RowName(title)
            Small(line)
        }
        Icon(look.colour(look.pair.muted), if (open) "M5 9l7 7 7-7" else "M9 5l7 7-7 7", size = 18.dp)
    }
}
