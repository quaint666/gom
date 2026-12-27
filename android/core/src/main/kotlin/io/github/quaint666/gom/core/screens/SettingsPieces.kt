package io.github.quaint666.gom.core.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.text
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.github.quaint666.gom.shared.Colours

/** One screen of Settings, or one like it: its [title], the way [back] where there is one, and [content], which scrolls. */
@Composable
internal fun SettingsPage(title: String, back: (() -> Unit)?, backWords: String = LocalWords.current.common.backToSettings,
    content: @Composable ColumnScope.() -> Unit) {
    val look = LocalLook.current
    Column(Modifier.fillMaxSize()) {
        Row(
            Modifier.fillMaxWidth().heightIn(min = 56.dp).background(look.colour(look.pair.surface)).padding(horizontal = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (back != null) {
                Box(
                    Modifier.size(48.dp).clip(RoundedCornerShape(24.dp)).clickable(role = Role.Button, onClick = back)
                        .semantics { contentDescription = backWords },
                    contentAlignment = Alignment.Center,
                ) { Icon(look.colour(look.pair.text), "M15 5l-7 7 7 7") }
            }
            BasicText(title, Modifier.padding(horizontal = 12.dp).semantics { heading() }, style = style(look.pair.text, 20, FontWeight.Bold))
        }
        Column(
            Modifier.fillMaxWidth().weight(1f).verticalScroll(rememberScrollState()).imePadding().padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp), content = content,
        )
    }
}

/** A row that leads somewhere, with how that is set now (SET-14). */
@Composable
internal fun SettingsRow(title: String, summary: String? = null, act: () -> Unit) {
    val look = LocalLook.current
    Column(
        Modifier.fillMaxWidth().heightIn(min = 56.dp).clip(RoundedCornerShape(12.dp)).background(look.colour(look.pair.surface))
            .clickable(role = Role.Button, onClick = act).padding(horizontal = 14.dp, vertical = 10.dp),
        verticalArrangement = Arrangement.Center,
    ) {
        BasicText(title, style = style(look.pair.text, 16, FontWeight.SemiBold))
        summary?.let { BasicText(it, style = style(look.pair.muted, 14)) }
    }
}

@Composable
internal fun SectionTitle(title: String) = BasicText(
    title.uppercase(), Modifier.padding(top = 6.dp).clearAndSetSemantics { heading(); text = AnnotatedString(title) },
    style = style(LocalLook.current.pair.muted, 13, FontWeight.Bold).copy(letterSpacing = 0.6.sp),
)

/** A choice of a few, side by side, the chosen one lit (UX-16). Pressing it again changes nothing. */
@Composable
internal fun <T> Segments(options: List<Pair<T, String>>, current: T, choose: (T) -> Unit) {
    val look = LocalLook.current
    Row(Modifier.fillMaxWidth().clip(CircleShape).background(look.colour(look.pair.tint)).padding(4.dp).selectableGroup()) {
        for ((value, label) in options) {
            val chosen = value == current
            Box(
                Modifier.weight(1f).heightIn(min = 44.dp).clip(CircleShape)
                    .background(if (chosen) look.colour(look.pair.btn) else Color.Transparent)
                    .selectable(selected = chosen, role = Role.RadioButton) { if (!chosen) choose(value) },
                contentAlignment = Alignment.Center,
            ) { BasicText(label, style = style(if (chosen) Colours.onBtn else look.pair.muted, 15, FontWeight.SemiBold, TextAlign.Center)) }
        }
    }
}
