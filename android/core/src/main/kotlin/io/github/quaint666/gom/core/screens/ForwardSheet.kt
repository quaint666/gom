package io.github.quaint666.gom.core.screens

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.input.InputTransformation
import androidx.compose.foundation.text.input.TextFieldDecorator
import androidx.compose.foundation.text.input.TextFieldLineLimits
import androidx.compose.foundation.text.input.maxLengthTrim
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import io.github.quaint666.gom.core.Gom
import io.github.quaint666.gom.core.chats.Conversation
import io.github.quaint666.gom.core.chats.matches
import io.github.quaint666.gom.core.say
import io.github.quaint666.gom.core.thread.FORWARD_MOST
import io.github.quaint666.gom.core.thread.Passed
import io.github.quaint666.gom.core.thread.Passing
import io.github.quaint666.gom.shared.Colours
import io.github.quaint666.gom.shared.Words
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** What a conversation needs to pass a message on: the list's chats, and the sending, which blocks. */
class Forwards(val chats: List<Conversation>, val send: (Passing, String, String) -> Passed,
    /** Whether a chat takes readable things, so that the server can read what goes into it. Blocks. */
    val readable: (String) -> Boolean)

/** How much of the words is shown as what is being passed on (`CLIP.forward`). */
private const val CLIP = 120
private val STICKER = 64.dp

/** Said in one line once every chosen chat has been tried: where it went, where it waits, and each refusal with why. */
internal fun forwardReport(results: List<Pair<String, Passed>>, words: Words, limits: Map<String, Any>): String {
    val sent = results.filter { it.second == Passed.Sent }.map { it.first }
    val queued = results.filter { it.second == Passed.Queued }.map { it.first }
    val failed = results.mapNotNull { (name, passed) ->
        val failure = (passed as? Passed.Failed)?.failure ?: return@mapNotNull null
        // Only a copy of a picture or file fails for want of a connection: words wait instead.
        if (failure.code == "network") words.chat.forwardNeedsNetwork(name)
        else if (results.size == 1) words.say(failure, limits) else "$name: ${words.say(failure, limits)}"
    }
    return (listOfNotNull(sent.takeIf { it.isNotEmpty() }?.let { words.chat.forwardedTo(it.joinToString(", ")) },
        queued.takeIf { it.isNotEmpty() }?.let { words.chat.forwardQueued(it.joinToString(", ")) }) + failed).joinToString(" ")
}

/** How much of the screen's height the choice of chats takes. */
private const val SHEET_HIGH = 0.9f

/**
 * Where to pass a message on (MSG-49): the conversations, newest first and searchable, hidden ones only once searched or ticked, up
 * to [FORWARD_MOST] ticked, and a note sent after it. [send] gets the ticked ids with their names, and the note. Out of an
 * encrypted chat ([readable] is given), the ticked ones that are not encrypted are named and asked about first (E2E-76).
 */
@Composable
internal fun ForwardSheet(gom: Gom, what: Passing, chats: List<Conversation>, owner: Boolean, limits: Map<String, Any>, busy: Boolean,
    close: () -> Unit, readable: ((String) -> Boolean)? = null, send: (List<Pair<String, String>>, String) -> Unit) {
    val words = LocalWords.current
    val look = LocalLook.current
    val typed = rememberTextFieldState()
    val note = rememberTextFieldState()
    var picked by rememberSaveable { mutableStateOf(listOf<String>()) }
    val scope = rememberCoroutineScope()
    var judging by remember { mutableStateOf(false) }
    /** The names to warn of, and what sends once the person says so. */
    var asking by remember { mutableStateOf<Pair<List<String>, () -> Unit>?>(null) }
    BackHandler { if (!busy) close() }

    val announcements = words.chat.announcements
    fun name(chat: Conversation) = if (chat.announcements) announcements else chat.title ?: "…"
    fun tick(id: String) {
        if (busy) return
        if (id in picked) picked = picked - id else if (picked.size < FORWARD_MOST) picked = picked + id
    }
    val query = typed.text.toString().trim()
    val open = chats.filter { !it.announcements || owner }
    val shown = open.filter { !it.hidden && matches(name(it), query) }
    val hidden = open.filter { it.hidden && ((query.isNotEmpty() && matches(name(it), query)) || it.id in picked) }

    Box(Modifier.fillMaxSize()) {
    Box(Modifier.fillMaxSize().background(look.colour(Colours.scrim)).pointerInput(busy) { detectTapGestures { if (!busy) close() } })
    Column(Modifier.align(Alignment.BottomCenter).safeDrawingPadding().imePadding().fillMaxWidth().fillMaxHeight(SHEET_HIGH)
        .clip(RoundedCornerShape(topStart = 16.dp, topEnd = 16.dp)).background(look.colour(look.pair.bg))
        .pointerInput(Unit) { detectTapGestures {} }.semantics { paneTitle = words.chat.forward }) {
        Row(Modifier.fillMaxWidth().background(look.colour(look.pair.surface)).padding(horizontal = 14.dp, vertical = 8.dp),
            horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            BasicText(words.chat.forward, Modifier.weight(1f).semantics { heading() }, style = style(look.pair.text, 18, FontWeight.SemiBold))
            LinkWords(words.common.cancel, strong = true) { if (!busy) close() }
        }
        Column(Modifier.padding(horizontal = 14.dp, vertical = 4.dp)) {
            what.sticker?.let { StickerPicture(stickerArt(gom.stickers, it, STICKER), STICKER) }
            if (what.body.isNotEmpty()) {
                BasicText(what.body.take(CLIP), style = style(look.pair.text, 15), maxLines = 2, overflow = TextOverflow.Ellipsis)
            }
            val pictures = what.attachments.count { it.kind == "image" }
            val files = what.attachments.size - pictures
            val carried = listOfNotNull(words.chat.pictureCount(pictures).takeIf { pictures > 0 },
                words.chat.fileCount(files).takeIf { files > 0 }).joinToString(", ")
            if (carried.isNotEmpty()) Hint(carried)
        }
        SearchBox(typed)
        LazyColumn(Modifier.weight(1f).fillMaxWidth().padding(horizontal = 14.dp)) {
            items(shown, key = { it.id }) { chat ->
                Tick(name(chat), chat.id in picked, picture = { Avatar(chat, gom.pictures, 32.dp) }) { tick(chat.id) }
            }
            if (hidden.isNotEmpty()) {
                item(key = "hidden") { Hint(words.chat.hiddenLabel) }
                items(hidden, key = { it.id }) { chat ->
                    Tick(name(chat), chat.id in picked, picture = { Avatar(chat, gom.pictures, 32.dp) }) { tick(chat.id) }
                }
            }
            if (shown.isEmpty() && hidden.isEmpty()) item(key = "none") { Hint(words.chat.noChatsFound) }
        }
        Column(Modifier.fillMaxWidth().background(look.colour(look.pair.surface)).padding(horizontal = 14.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)) {
            if (picked.size >= FORWARD_MOST) Hint(words.chat.forwardMax(FORWARD_MOST))
            val shape = RoundedCornerShape(8.dp)
            val most = (limits["messageChars"] as? Long)?.toInt()
            BasicTextField(
                note, Modifier.fillMaxWidth().heightIn(min = 48.dp).clip(shape).background(look.colour(look.pair.bg))
                    .border(1.dp, look.colour(look.pair.edge), shape).semantics { contentDescription = words.chat.forwardNote },
                inputTransformation = most?.let { InputTransformation.maxLengthTrim(it) }, textStyle = style(look.pair.text, 16),
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
                lineLimits = TextFieldLineLimits.MultiLine(maxHeightInLines = 3), cursorBrush = SolidColor(look.colour(look.pair.link)),
                decorator = TextFieldDecorator { field ->
                    Box(Modifier.padding(horizontal = 12.dp, vertical = 12.dp)) {
                        if (note.text.isEmpty()) BasicText(words.chat.forwardNotePlaceholder, style = style(look.pair.muted, 16))
                        field()
                    }
                },
            )
            val label = if (picked.isEmpty()) words.chat.forward else "${words.chat.forward} (${picked.size})"
            Button(label, enabled = !busy && !judging && picked.isNotEmpty()) {
                // In the order they were ticked; one that has left the list meanwhile is passed over.
                val to = picked.mapNotNull { id -> chats.firstOrNull { it.id == id }?.let { id to name(it) } }
                val added = note.text.toString().trim()
                if (readable == null) send(to, added)
                else {
                    judging = true
                    scope.launch {
                        val unsealed = withContext(Dispatchers.IO) { to.filter { readable(it.first) } }
                        judging = false
                        if (unsealed.isEmpty()) send(to, added) else asking = unsealed.map { it.second } to { send(to, added) }
                    }
                }
            }
            if (busy) Hint(words.chat.forwarding)
        }
    }
    }
    asking?.let { (names, go) ->
        Sheet(words.chat.forwardReadableQ, { asking = null }) {
            Question(words.chat.forwardReadableQ, names.joinToString(", ") + "\n" + words.chat.forwardReadable(names.size),
                words.chat.forward, words.common.cancel, { asking = null }) {
                asking = null
                go()
            }
        }
    }
}
