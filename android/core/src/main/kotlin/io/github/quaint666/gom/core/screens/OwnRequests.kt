package io.github.quaint666.gom.core.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import io.github.quaint666.gom.core.groups.GroupsApi
import io.github.quaint666.gom.core.groups.Waiting
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/**
 * The people a plain member asked to add who still wait for a yes, each with a way to take the request back (GRP-8). Read again
 * when [news] or [done] changes.
 */
@Composable
internal fun OwnRequests(api: GroupsApi, chat: String, news: Int, done: Int, busy: Boolean, takeBack: (String) -> Unit) {
    val words = LocalWords.current
    var mine by remember(chat) { mutableStateOf(emptyList<Waiting>()) }
    LaunchedEffect(chat, news, done) {
        withContext(Dispatchers.IO) { api.mine(chat) }?.let { mine = it }
    }
    if (mine.isEmpty()) return
    SectionTitle(words.group.waiting)
    for (one in mine) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            BasicText(one.name, Modifier.weight(1f), style = style(LocalLook.current.pair.text, 16))
            SmallButton(words.friends.withdraw, named = "${words.friends.withdraw} ${one.name}") { if (!busy) takeBack(one.id) }
        }
    }
}
