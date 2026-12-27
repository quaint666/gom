package io.github.quaint666.gom.core.screens

import android.graphics.Bitmap
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import io.github.quaint666.gom.core.Gom
import io.github.quaint666.gom.shared.Colours
import io.github.quaint666.gom.shared.Tone
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

// The Settings menu as the web draws it (`settings/menu.tsx`, Styles/40 and 90): a card for the person, then rows in groups,
// each with a picture on the colour of its kind.

/** A row's picture and the colour under it, the same in light, dark and pure black. */
internal class NavIcon(val kind: Tone, vararg val strokes: String)

/** The web's pictures (`view/icons.tsx`) and kinds (`settings/menu.tsx`). */
internal object NavIcons {
    val notifications = NavIcon(Colours.kindNotice, "M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z", "M10 21h4")
    val appearance = NavIcon(Colours.kindLook, "M12 3a9 9 0 1 0 0 18c1.1 0 1.6-.7 1.6-1.5 0-.9-.8-1.3-.8-2.1 0-.9.7-1.5 1.6-1.5H16a5 5 0 0 0 5 -5c0-4.4-4-7.9-9-7.9z", "M7.5 12h.01", "M9.5 7.5h.01", "M14.5 7.5h.01")
    val stickers = NavIcon(Colours.kindLook, "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0 -18z", "M8 14.5s1.5 2 4 2 4-2 4-2", "M9 9.5h.01", "M15 9.5h.01")
    val privacy = NavIcon(Colours.kindPrivacy, "M6 11h12v9H6z", "M8.5 11V8a3.5 3.5 0 0 1 7 0v3")
    val account = NavIcon(Colours.kindPrivacy, "M12 3l7 3v5c0 4.5-3 8.2-7 10-4-1.8-7-5.5-7-10V6z", "M9 12l2 2 4-4")
    val keys = NavIcon(Colours.kindPrivacy, "M8 15.5a3.5 3.5 0 1 0 0 -7 3.5 3.5 0 0 0 0 7z", "M11.5 12H21", "M18 12v3", "M21 12v2")
    val files = NavIcon(Colours.kindApp, "M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3z", "M4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6", "M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3")
    val invites = NavIcon(Colours.kindPeople, "M9 9h10v10H9z", "M5 15V5h10")
    val people = NavIcon(Colours.kindPeople, "M9 11a3.5 3.5 0 1 0 0 -7 3.5 3.5 0 0 0 0 7z", "M2.5 20c0-3.5 2.9-6 6.5-6s6.5 2.5 6.5 6", "M16 4.3a3.5 3.5 0 0 1 0 6.4", "M18 14.3c2 .7 3.5 2.5 3.5 5.7")
    val packs = NavIcon(Colours.kindLook, "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0 -18z", "M8 14.5s1.5 2 4 2 4-2 4-2", "M9 9.5h.01", "M15 9.5h.01")
    val contact = NavIcon(Colours.kindApp, "M3 6h18v12H3z", "M3 7l9 7 9-7")
    val reports = NavIcon(Colours.kindPeople, "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0 -18z", "M12 7.5v5.5M12 16.5h.01")
    val storage = NavIcon(Colours.kindApp, "M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3z", "M4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6", "M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3")
    val whatsNew = NavIcon(Colours.kindApp, "M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z", "M18.5 15l.7 2 2 .7-2 .7-.7 2-.7-2-2-.7 2-.7z")
    val help = NavIcon(Colours.kindApp, "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0 -18z", "M12 11v5.5", "M12 7.5h.01")
    val policy = NavIcon(Colours.kindPrivacy, "M12 3l7 3v5c0 4.5-3 8.2-7 10-4-1.8-7-5.5-7-10V6z", "M9 12l2 2 4-4")
    val terms = NavIcon(Colours.kindApp, "M6 3h8l4 4v14H6z", "M14 3v4h4", "M9 13h6M9 17h6")
    val source = NavIcon(Colours.kindApp, "M8 7l-5 5 5 5", "M16 7l5 5-5 5")
}

private val CARD = RoundedCornerShape(16.dp)
private const val CHEVRON = "M9 5l7 7-7 7"

/** Rows in one card, a line between each two. */
@Composable
internal fun NavGroup(rows: @Composable ColumnScope.() -> Unit) {
    val look = LocalLook.current
    Column(
        Modifier.fillMaxWidth().clip(CARD).background(look.colour(look.pair.border)).border(1.dp, look.colour(look.pair.border), CARD)
            .padding(1.dp).clip(RoundedCornerShape(15.dp)),
        verticalArrangement = Arrangement.spacedBy(1.dp), content = rows,
    )
}

/** A row of a [NavGroup] that leads somewhere, with how that is set now (SET-14). */
@Composable
internal fun NavRow(icon: NavIcon, title: String, summary: String? = null, act: () -> Unit) {
    val look = LocalLook.current
    Row(
        Modifier.fillMaxWidth().background(look.colour(look.pair.surface)).clickable(role = Role.Button, onClick = act)
            .heightIn(min = 58.dp).padding(horizontal = 14.dp, vertical = 8.dp),
        horizontalArrangement = Arrangement.spacedBy(14.dp), verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.size(34.dp).clip(RoundedCornerShape(8.dp)).background(look.colour(icon.kind)), contentAlignment = Alignment.Center) {
            Icon(look.colour(Colours.onBtn), *icon.strokes, size = 20.dp)
        }
        Column(Modifier.weight(1f)) {
            BasicText(title, style = style(look.pair.text, 16, FontWeight.SemiBold))
            summary?.let { BasicText(it, style = style(look.pair.muted, 13), maxLines = 1, overflow = TextOverflow.Ellipsis) }
        }
        Icon(look.colour(look.pair.muted), CHEVRON, size = 18.dp)
    }
}

/** The person's cover, picture and names, leading to their profile. */
@Composable
internal fun ProfileCard(gom: Gom, name: String, gomId: String, avatar: String?, cover: String?, act: () -> Unit) {
    val look = LocalLook.current
    val picture by produceState<Bitmap?>(null, cover) {
        value = cover?.let { withContext(Dispatchers.IO) { gom.pictures.load(it, "covers") } }
    }
    Column(
        Modifier.fillMaxWidth().clip(CARD).background(look.colour(look.pair.surface)).border(1.dp, look.colour(look.pair.border), CARD)
            .clickable(role = Role.Button, onClick = act),
    ) {
        Box(Modifier.fillMaxWidth().height(96.dp).background(look.colour(look.pair.tint))) {
            picture?.let { Image(it.asImageBitmap(), null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop) }
        }
        Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp), verticalAlignment = Alignment.Bottom) {
            // The picture stands over the cover's lower edge, ringed in the card's colour.
            Box(Modifier.offset(y = (-13).dp).size(72.dp).clip(CircleShape).background(look.colour(look.pair.surface)), contentAlignment = Alignment.Center) {
                Avatar(name, avatar, gom.pictures, 64.dp)
            }
            Column(Modifier.weight(1f).padding(start = 16.dp, bottom = 16.dp)) {
                BasicText(name, style = style(look.pair.text, 18, FontWeight.Bold))
                BasicText("@$gomId", style = style(look.pair.muted, 14))
            }
            Box(Modifier.padding(bottom = 22.dp)) { Icon(look.colour(look.pair.muted), CHEVRON, size = 18.dp) }
        }
    }
}
