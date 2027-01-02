package io.github.quaint666.gom.core.screens

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.foundation.text.input.setTextAndPlaceCursorAtEnd
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.core.net.toUri
import io.github.quaint666.gom.core.Failure
import io.github.quaint666.gom.core.Gom
import io.github.quaint666.gom.core.Me
import io.github.quaint666.gom.core.chats.Conversation
import io.github.quaint666.gom.core.chats.matches
import io.github.quaint666.gom.core.e2e.ReadableWords
import io.github.quaint666.gom.core.number
import io.github.quaint666.gom.core.say
import io.github.quaint666.gom.core.share.HandOver
import io.github.quaint666.gom.core.share.handOver
import io.github.quaint666.gom.core.share.joined
import io.github.quaint666.gom.core.share.shareTargets
import io.github.quaint666.gom.core.share.bubbleless
import io.github.quaint666.gom.core.share.faceOf
import io.github.quaint666.gom.core.share.shortcutsOf
import io.github.quaint666.gom.core.share.someNeedKeys
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** What says of a chat whether readable things may go into it, from the list's [chats]. */
private fun readableWords(gom: Gom, chats: List<Conversation>) = ReadableWords(gom.kept,
    { gom.client.kept()?.let { it.limits["encryption"] == true } }, { id -> chats.firstOrNull { it.id == id } }, { gom.http.get(it) })

/** Whether this phone holds the keys to seal what goes to an encrypted chat. */
private fun Gom.seals(me: Me): Boolean = e2e?.holds(me.id) == true

/** Keeps Android's shortcuts to the recent chats as the list has them (PLT-53). */
@Composable
internal fun ChatShortcuts(gom: Gom, me: Me, chats: List<Conversation>?) {
    val announcements = LocalWords.current.chat.announcements
    val context = LocalContext.current.applicationContext
    LaunchedEffect(chats, announcements) {
        if (chats == null) return@LaunchedEffect
        withContext(Dispatchers.IO) {
            val targets = shareTargets(chats, me.owner, gom.kept::isSealed, readableWords(gom, chats), gom.seals(me))
            // A list that arrives while the person signs out brings nothing back (ACC-41).
            if (gom.account.signedIn) {
                gom.notices.shut(bubbleless(chats))
                gom.shortcuts.show(shortcutsOf(chats, targets, { faceOf(it, gom.kept, context) }) { if (it.announcements) announcements else it.title.orEmpty() })
            }
        }
    }
}

/**
 * Where a share goes (PLT-51): the chats that can be written in, searchable. The one chosen gets the files in its tray and the
 * words in its field, and [open] shows it; nothing is sent. [writing] is what is being written in a chat.
 */
@Composable
internal fun SharePicker(gom: Gom, me: Me, chats: List<Conversation>?, writing: (String) -> Writing, open: (String) -> Unit) {
    val words = LocalWords.current
    val look = LocalLook.current
    val scope = rememberCoroutineScope()
    val context = LocalContext.current.applicationContext
    val typed = rememberTextFieldState()
    var busy by remember { mutableStateOf(false) }
    var refused by remember { mutableStateOf<Failure?>(null) }
    var needKeys by remember { mutableStateOf(false) }
    val targets by produceState<List<Conversation>?>(null, chats) {
        value = chats?.let { all ->
            withContext(Dispatchers.IO) {
                val readable = readableWords(gom, all)
                val seals = gom.seals(me)
                needKeys = someNeedKeys(all, me.owner, gom.kept::isSealed, readable, seals)
                shareTargets(all, me.owner, gom.kept::isSealed, readable, seals)
            }
        }
    }
    BackHandler { if (!busy) gom.sharing.cancel() }

    fun choose(id: String) {
        val all = chats ?: return
        if (busy) return
        busy = true
        refused = null
        scope.launch {
            var note: String? = null
            val result = withContext(Dispatchers.IO) {
                // Encryption may have been switched on since the app last asked.
                val limits = gom.client.read()?.limits.orEmpty()
                val most = limits.number("attachments")
                var room = if (most > 0) (most - gom.tray.items(me.id, id).count { !it.voice }).coerceAtLeast(0) else Int.MAX_VALUE
                handOver(gom.shares, id, readableWords(gom, all), gom.seals(me)) { file ->
                    if (room > 0) {
                        room--
                        gom.tray.addOne(context, me.id, id, file.file.toUri(), file.name, file.type, mostBytes(limits, file.type))
                    } else {
                        note = words.errors.tooManyAttachments(most)
                    }
                } to limits.number("messageChars")
            }
            val (done, chars) = result
            when (done) {
                is HandOver.Done -> {
                    if (done.words.isNotBlank()) {
                        val field = writing(id)
                        // The words are for a new message, not for a change to an old one.
                        if (field.editing != null) field.cancel()
                        field.draft.setTextAndPlaceCursorAtEnd(joined(field.draft.text.toString(), done.words, chars))
                    }
                    if (gom.sharing.unread > 0) note = words.chat.shareUnreadable(gom.sharing.unread)
                    gom.sharing.done(note)
                    open(id)
                }
                is HandOver.Refused -> refused = done.failure
                HandOver.Gone -> gom.sharing.done()
            }
            busy = false
        }
    }

    // A chat chosen in Android's share sheet is taken at once; one that cannot take it leaves the person to choose.
    LaunchedEffect(targets, gom.sharing.chosen) {
        val at = gom.sharing.chosen ?: return@LaunchedEffect
        val all = targets ?: return@LaunchedEffect
        gom.sharing.tried()
        if (all.any { it.id == at }) choose(at)
    }

    val announcements = words.chat.announcements
    val shown = targets?.filter { matches(if (it.announcements) announcements else it.title.orEmpty(), typed.text.toString()) }
    Column(Modifier.fillMaxSize().background(look.colour(look.pair.bg)).safeDrawingPadding()) {
        Row(Modifier.fillMaxWidth().background(look.colour(look.pair.surface)).padding(horizontal = 14.dp, vertical = 8.dp),
            horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            BasicText(words.chat.shareTitle, Modifier.weight(1f).semantics { heading() }, style = style(look.pair.text, 18, FontWeight.SemiBold))
            SmallButton(words.common.cancel) { if (!busy) gom.sharing.cancel() }
        }
        SearchBox(typed)
        Column(Modifier.padding(horizontal = 12.dp)) {
            val unread = gom.sharing.unread
            if (unread > 0) ErrorBox(words.chat.shareUnreadable(unread))
            ErrorBox(refused?.let { words.say(it) })
            if (busy) Hint(words.chat.shareReading)
            if (needKeys) Hint(words.chat.shareNeedsKeys)
            else if (shown?.isEmpty() == true) Hint(words.chat.noChatsFound)
        }
        LazyColumn(Modifier.weight(1f).fillMaxWidth()) {
            items(shown.orEmpty(), key = { it.id }) { chat ->
                Row(Modifier.fillMaxWidth().clickable(enabled = !busy, role = Role.Button) { choose(chat.id) }.heightIn(min = 56.dp)
                    .padding(horizontal = 14.dp, vertical = 8.dp), horizontalArrangement = Arrangement.spacedBy(12.dp),
                    verticalAlignment = Alignment.CenterVertically) {
                    Avatar(chat, gom.pictures, 40.dp)
                    BasicText(titleOf(chat), Modifier.weight(1f), style = style(look.pair.text, 16), maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
            }
        }
    }
}
