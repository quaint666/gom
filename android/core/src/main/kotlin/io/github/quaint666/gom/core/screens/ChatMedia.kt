package io.github.quaint666.gom.core.screens

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import io.github.quaint666.gom.core.Gom
import io.github.quaint666.gom.core.chats.Conversation
import io.github.quaint666.gom.core.chats.listTime
import io.github.quaint666.gom.core.thread.MediaItem
import io.github.quaint666.gom.core.thread.MediaPage
import io.github.quaint666.gom.shared.Colours
import java.time.ZoneId
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

private const val COLUMNS = 4
private const val PLAY_MARK = "M8 5l11 7-11 7z"
/** The server's names for its two lists: videos are with the pictures. */
private const val PICTURES = "image"
private const val FILES = "file"

/** What a conversation's two lists hold, and how far back each was asked for (MED-20). */
internal class Media(val pictures: Shelf, val files: Shelf) {
    /** The picture the viewer shows, and the video whose card is open. */
    var viewing by mutableStateOf<String?>(null)
    var video by mutableStateOf<String?>(null)
}

/** One list. [pages] is how many the person has asked for. */
internal class Shelf(private val asked: () -> Int, private val ask: (Int) -> Unit) {
    var items by mutableStateOf<List<MediaItem>?>(null)
    var hasMore by mutableStateOf(false)
    var failed by mutableStateOf(false)
    val pages: Int get() = asked()
    fun more() = ask(asked() + 1)
}

/** One list as it was last shown. */
private class SeenShelf(val items: List<MediaItem>, val hasMore: Boolean, val pages: Int)

/** The server's [pages] pages of one list, one after the other; null when one could not be had. Blocks. */
private fun fetch(gom: Gom, chat: String, kind: String, pages: Int): MediaPage? {
    val path = "/api/conversations/${chat.filter { it.isLetterOrDigit() || it == '-' }}/media?kind=$kind"
    val items = mutableListOf<MediaItem>()
    var more = true
    var page = 0
    while (more && page < pages) {
        val before = items.lastOrNull()?.let { "&before=${it.message.seq}" }.orEmpty()
        val answer = gom.http.get(path + before)
        val got = answer.takeIf { it.ok }?.let { MediaPage.parse(it.body) } ?: return null
        items += got.items
        more = got.hasMore && got.items.isNotEmpty()
        page++
    }
    return MediaPage(items, more)
}

/** The lists of [chat], asked for while [shown], and again when something new is said there (GRP-22). */
@Composable
internal fun rememberMedia(gom: Gom, me: String, chat: Conversation, shown: Boolean): Media {
    fun name(kind: String) = "media/${chat.id}/$kind"
    fun last(kind: String) = gom.seen.pages[name(kind)] as SeenShelf?
    var picturePages by rememberSaveable(chat.id) { mutableIntStateOf(last(PICTURES)?.pages ?: 1) }
    var filePages by rememberSaveable(chat.id) { mutableIntStateOf(last(FILES)?.pages ?: 1) }
    val media = remember(chat.id) {
        fun Shelf.filled(kind: String) = apply {
            last(kind)?.let {
                items = it.items
                hasMore = it.hasMore
            }
        }
        Media(Shelf({ picturePages }) { picturePages = it }.filled(PICTURES), Shelf({ filePages }) { filePages = it }.filled(FILES))
    }
    // Encrypted ones are opened as the chat opens them; the words are held for as long as this is.
    val opened = remember(chat.id) { OpenedWords(gom.e2e, me, chat.id, gom.attachments) }
    LaunchedEffect(chat.id, shown, picturePages, filePages, chat.lastSeq) {
        if (!shown) return@LaunchedEffect
        // One after the other, the pictures first.
        for ((shelf, kind) in listOf(media.pictures to PICTURES, media.files to FILES)) {
            val pages = shelf.pages
            val got = withContext(Dispatchers.IO) { fetch(gom, chat.id, kind, pages) }
            shelf.failed = got == null
            if (got != null) {
                val items = withContext(Dispatchers.IO) { got.items.map { read(opened, it, chat.group) } }
                shelf.items = items
                shelf.hasMore = got.hasMore
                gom.seen.pages[name(kind)] = SeenShelf(items, got.hasMore, pages)
            }
        }
    }
    return media
}

/** [item] with its message opened, where it is encrypted and this phone holds the key; else as it was. Blocks. */
private fun read(words: OpenedWords, item: MediaItem, group: Boolean): MediaItem {
    if (!item.message.sealed) return item
    val one = listOf(item.message)
    words.restore(one)
    words.open(one, group)
    return words.draw(one, "", 0)?.firstOrNull()?.let { MediaItem(it, item.durationMs) } ?: item
}

/** Pictures and videos apart from files, newest first, each with its sender and words; "see more" for older ones. */
@Composable
internal fun MediaLists(media: Media, gom: Gom, me: String, files: Files) {
    val words = LocalWords.current
    val pictures = media.pictures.items
    val others = media.files.items
    if (media.pictures.failed || media.files.failed) ErrorBox(words.errors.network)
    else if (pictures == null || others == null) Hint(words.common.loading)
    // One still sealed did not open on this phone.
    if ((pictures.orEmpty() + others.orEmpty()).any { it.message.sealed }) Hint(words.chat.cannotOpen)

    val tiles = pictures.orEmpty().filter { !it.message.sealed && it.file.id != null && !it.file.removed }
    if (tiles.isNotEmpty()) {
        SectionTitle(words.chat.picturesHeading)
        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            for (line in tiles.chunked(COLUMNS)) {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    for (item in line) MediaTile(item, gom, Modifier.weight(1f).aspectRatio(1f)) {
                        if (item.file.kind == "video") media.video = item.file.id else media.viewing = item.file.id
                    }
                    repeat(COLUMNS - line.size) { Spacer(Modifier.weight(1f)) }
                }
            }
        }
        if (media.pictures.hasMore) Button(words.common.seeMore, secondary = true) { media.pictures.more() }
    }

    val cards = others.orEmpty().filter { !it.message.sealed && it.file.carded() }
    if (cards.isNotEmpty()) {
        SectionTitle(words.chat.filesHeading)
        for (item in cards) {
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                SentBy(item, me)
                FileCards(listOf(item.file), files, sent = true, ink = LocalLook.current.pair.text)
            }
        }
        if (media.files.hasMore) Button(words.common.seeMore, secondary = true) { media.files.more() }
    }
}

/** Who sent it, when, and what they said with it. */
@Composable
private fun SentBy(item: MediaItem, me: String) {
    val words = LocalWords.current
    val look = LocalLook.current
    val message = item.message
    val who = if (message.senderId == me) words.common.you else message.senderName
    BasicText("$who · ${listTime(message.createdAt, System.currentTimeMillis(), ZoneId.systemDefault(), words)}",
        style = style(look.pair.muted, 13))
    if (message.body.isNotEmpty()) BasicText(message.body, style = style(look.pair.text, 14), maxLines = 3)
}

@Composable
private fun MediaTile(item: MediaItem, gom: Gom, modifier: Modifier, tap: () -> Unit) {
    val words = LocalWords.current
    val look = LocalLook.current
    val id = item.file.id ?: return
    val video = item.file.kind == "video"
    val name = item.file.name.orEmpty()
    val label = if (video) words.chat.videoLabel(name, item.durationMs?.let { timeOf((it / 1000).toInt()) }.orEmpty()) else name
    // A video's still picture, where its sender's device made one.
    val bitmap = loaded(gom.attachments, id, small = true)
    Box(modifier.clip(RoundedCornerShape(8.dp)).background(look.colour(look.pair.tint)).clickable(role = Role.Button, onClick = tap)
        .semantics { contentDescription = label }, contentAlignment = Alignment.Center) {
        if (bitmap != null) Image(bitmap.asImageBitmap(), null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
        if (video) {
            Box(Modifier.size(40.dp).clip(CircleShape).background(look.colour(Colours.scrim)), contentAlignment = Alignment.Center) {
                Icon(look.colour(Colours.onBtn), PLAY_MARK)
            }
        }
    }
}

/**
 * Over the information: a picture shown large, from which [goTo] goes to its message, or a video's card, which opens it as a
 * message's card does.
 */
@Composable
internal fun MediaViewer(media: Media, gom: Gom, me: String, files: Files, goTo: (String) -> Unit) {
    val words = LocalWords.current
    val items = media.pictures.items.orEmpty().filterNot { it.message.sealed }
    media.viewing?.let { at ->
        // Oldest first, as the viewer steps through them.
        val shown = viewable(items.asReversed().map { it.message }.distinctBy { it.id }.map { message ->
            message.copy(attachments = items.filter { it.message.id == message.id }.map { it.file })
        })
        if (shown.none { it.id == at }) {
            // Taken back, removed or run out while it was open (MED-23). Not yet fetched again after a turn: it waits.
            LaunchedEffect(at, media.pictures.items) { if (media.pictures.items != null) media.viewing = null }
        } else {
            PictureViewer(shown, at, moved = { media.viewing = it }, gom.attachments,
                name = { if (it.senderId == me) words.common.you else it.senderName },
                goTo = { media.viewing = null; goTo(it.id) }, close = { media.viewing = null })
        }
    }
    media.video?.let { id ->
        val item = items.firstOrNull { it.file.id == id } ?: return@let
        Sheet(words.common.video, { media.video = null }) {
            SentBy(item, me)
            FileCards(listOf(item.file), files, sent = true, ink = LocalLook.current.pair.text)
            Choice(words.chat.goToMessage) { media.video = null; goTo(item.message.id) }
            Choice(words.common.close) { media.video = null }
        }
    }
}
