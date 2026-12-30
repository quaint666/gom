package io.github.quaint666.gom.core.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.unit.dp
import io.github.quaint666.gom.core.say

/** Who may see that you read a message, and the people you blocked (SET-8). */
@Composable
internal fun PrivacyPart(data: SettingsData, back: () -> Unit) {
    val words = LocalWords.current
    val sending = rememberSending()
    SettingsPage(words.settings.privacy, back) {
        ErrorBox(sending.failure?.let { words.say(it) })
        SectionTitle(words.settings.seen)
        val profile = data.profile
        if (profile == null) Hint(words.common.loading)
        else Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)).background(LocalLook.current.colour(LocalLook.current.pair.surface))
            .padding(horizontal = 14.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Toggle(words.settings.receipts, profile.receipts) { on ->
                if (!sending.busy) {
                    data.profile = profile.copy(receipts = on)
                    // Refused: the switch goes back (UX-14).
                    sending.send({ data.api.receipts(on) }, stay = true, refused = { data.profile = profile; false }) {}
                }
            }
            Hint(words.settings.receiptsNote)
        }
        SectionTitle(words.settings.blocked)
        val blocked = data.blocked
        when {
            blocked == null -> Hint(words.common.loading)
            blocked.isEmpty() -> Hint(words.settings.blockedNone)
            else -> for (person in blocked) {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                    BasicText(person.name, Modifier.weight(1f), style = style(LocalLook.current.pair.text, 16))
                    SmallButton(words.friends.unblock) {
                        sending.send({ data.api.unblock(person.id) }, stay = true) { data.blocked = data.blocked?.filterNot { it.id == person.id } }
                    }
                }
            }
        }
        Hint(words.settings.blockedNote)
    }
}
