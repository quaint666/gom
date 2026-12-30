package io.github.quaint666.gom.core.screens

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import io.github.quaint666.gom.core.Gom
import io.github.quaint666.gom.core.MEDIA_CHOICES
import io.github.quaint666.gom.core.PhoneRoom
import io.github.quaint666.gom.core.chats.Conversation
import io.github.quaint666.gom.core.chats.listTime
import io.github.quaint666.gom.core.empty
import io.github.quaint666.gom.core.roomOf
import io.github.quaint666.gom.core.thread.Attached
import io.github.quaint666.gom.core.thread.ThreadMessage
import io.github.quaint666.gom.shared.Colours
import io.github.quaint666.gom.shared.Words
import java.time.ZoneId
import java.util.Locale
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

private const val KILOBYTE = 1024L
private const val MEGABYTE = 1024 * KILOBYTE
private const val GIGABYTE = 1024 * MEGABYTE

/** A kept file over this is listed by itself (MED-48). */
private const val BIG = 5 * MEGABYTE

/** "12 KB", "312 MB", "1.4 GB", with the decimal mark of [locale], a [Words.locale]. */
internal fun room(bytes: Long, locale: String): String = when {
    bytes in 1 until MEGABYTE -> "${(bytes + KILOBYTE - 1) / KILOBYTE} KB"
    bytes < GIGABYTE -> "${(bytes + MEGABYTE / 2) / MEGABYTE} MB"
    bytes % GIGABYTE == 0L -> "${bytes / GIGABYTE} GB"
    else -> String.format(Locale.forLanguageTag(locale), "%.1f GB", bytes.toDouble() / GIGABYTE)
}

/** A file kept on this phone; [chat] and [message] are those of the saved message that carries it, where there is one. */
private data class KeptFile(val id: String, val bytes: Long, val chat: String?, val message: String?)

/** A large file as its message names it: what it is, and when it was sent. */
private data class Told(val file: Attached, val at: Long)

private data class ChatFiles(val title: String, val ids: Set<String>, val bytes: Long)

/** What the page says is taken, read at once. */
private data class FilesTaken(val phone: PhoneRoom, val cache: Long, val files: List<KeptFile>, val chats: List<ChatFiles>,
    val told: Map<String, Told>, val titles: Map<String, String>)

private fun taken(gom: Gom, user: String, phone: PhoneRoom, cache: Long): FilesTaken {
    val where = gom.chats.fileMessages()
    val files = gom.media.attachments().map { (id, bytes) -> KeptFile(id, bytes, where[id]?.first, where[id]?.second) }
        .sortedByDescending { it.bytes }
    val rows = rows(gom, user)
    val titles = rows.mapNotNull { chat -> (chat.title ?: chat.peerName)?.let { chat.id to it } }.toMap()
    val chats = files.groupBy { it.chat }.mapNotNull { (chat, its) ->
        titles[chat]?.let { title -> ChatFiles(title, its.map { it.id }.toSet(), its.sumOf { it.bytes }) }
    }.sortedByDescending { it.bytes }
    val groups = rows.filter { it.group }.map { it.id }.toSet()
    return FilesTaken(phone, cache + gom.media.previews(), files, chats, told(gom, user, files.filter { it.bytes > BIG }, groups), titles)
}

/** What the messages of [files] say of them, an encrypted one opened as its chat opens it. Blocks. */
private fun told(gom: Gom, user: String, files: List<KeptFile>, groups: Set<String>): Map<String, Told> {
    val wanted = files.map { it.id }.toSet()
    return files.groupBy { it.chat }.flatMap { (chat, its) ->
        if (chat == null) return@flatMap emptyList()
        val messages = its.mapNotNull { it.message }.distinct().mapNotNull { ThreadMessage.of(JSONObject(it)) }
        val words = OpenedWords(gom.e2e, user, chat, gom.attachments)
        words.restore(messages)
        words.open(messages, chat in groups)
        val read = words.draw(messages, "", 0).orEmpty().associateBy { it.id }
        // One that does not open is named by what the server says of it: its kind alone.
        messages.flatMap { message ->
            val opened = read[message.id]?.attachments?.takeIf { it.isNotEmpty() } ?: message.attachments
            opened.mapNotNull { file -> file.id?.takeIf { it in wanted }?.let { it to Told(file, message.createdAt) } }
        }
    }.toMap()
}

/** The conversations, from the list kept on the phone. */
private fun rows(gom: Gom, user: String): List<Conversation> {
    val list = gom.chats.keptList(user) ?: return emptyList()
    val rows = try { JSONArray(list) } catch (_: JSONException) { return emptyList() }
    return (0 until rows.length()).mapNotNull { rows.optJSONObject(it)?.let(Conversation::of) }
}

/**
 * What Gom takes on this phone and its share of the storage, with each part that can be cleared or removed (MED-46 to MED-51).
 * Nothing here removes a message or anything on the server, and what is not yet sent or was saved to the phone is not touched.
 */
@Composable
internal fun FilesPart(gom: Gom, user: String, data: SettingsData, back: () -> Unit) {
    val words = LocalWords.current
    val context = LocalContext.current.applicationContext
    val scope = rememberCoroutineScope()
    var most by remember { mutableStateOf(gom.kept.mediaMost ?: MEDIA_CHOICES.first()) }
    var now by remember { mutableStateOf<FilesTaken?>(null) }
    var choosing by rememberSaveable { mutableStateOf(false) }
    var sure by remember { mutableStateOf<Set<String>?>(null) }
    var chosen by rememberSaveable { mutableStateOf(listOf<String>()) }

    /** Does [change] to what is kept, then says what is left. */
    fun then(change: () -> Unit = {}) {
        scope.launch {
            val (read, size) = withContext(Dispatchers.IO) {
                change()
                taken(gom, user, PhoneRoom.of(context), roomOf(context.cacheDir)) to gom.media.size()
            }
            now = read
            data.filesSize = size
        }
    }
    LaunchedEffect(Unit) { then() }

    val read = now
    val big = read?.files.orEmpty().filter { it.bytes > BIG }

    /** The question before files go, over the page. */
    @Composable
    fun Asking() {
        val ids = sure ?: return
        Sheet(words.settings.filesRemove, { sure = null }) {
            Question(words.settings.filesRemoveQ(ids.size), null, words.settings.filesRemove, words.common.cancel, { sure = null }) {
                sure = null
                chosen = emptyList()
                then { gom.media.remove(ids) }
            }
        }
    }

    if (choosing) {
        BackHandler { choosing = false }
        Box(Modifier.fillMaxSize()) {
            SettingsPage(words.settings.filesBig, { choosing = false }, words.common.back) {
                if (big.isEmpty()) Hint(words.settings.filesNone)
                else {
                    val all = big.all { it.id in chosen }
                    ButtonRow(end = true) {
                        SmallButton(if (all) words.settings.filesSelectNone else words.settings.filesSelectAll) {
                            chosen = if (all) emptyList() else big.map { it.id }
                        }
                    }
                    NavGroup {
                        big.forEach { file ->
                            BigRow(gom, file, read?.told?.get(file.id), read?.titles?.get(file.chat), file.id in chosen) {
                                chosen = if (file.id in chosen) chosen - file.id else chosen + file.id
                            }
                        }
                    }
                    val picked = big.filter { it.id in chosen }
                    Hint(words.settings.filesSelected(picked.size, room(picked.sumOf { it.bytes }, words.locale)))
                    Button(words.settings.filesRemove, enabled = picked.isNotEmpty()) { sure = picked.map { it.id }.toSet() }
                }
            }
            Asking()
        }
        return
    }

    Box(Modifier.fillMaxSize()) {
        SettingsPage(words.settings.files, back) {
            if (read == null) return@SettingsPage
            Share(read.phone)
            Part(words.settings.filesCache, room(read.cache, words.locale), words.settings.filesCacheNote) {
                Button(words.settings.filesClean, secondary = true, enabled = read.cache > 0) {
                    then {
                        gom.media.clearPreviews()
                        empty(context.cacheDir)
                    }
                }
            }
            Part(words.settings.filesBig, room(big.sumOf { it.bytes }, words.locale), null) {
                Button(words.settings.filesSee, secondary = true) { choosing = true }
            }
            SectionTitle(words.settings.filesChats)
            if (read.chats.isEmpty()) Hint(words.settings.filesNone)
            else NavGroup {
                read.chats.forEach { chat ->
                    NavRow(NavIcons.files, chat.title, value = room(chat.bytes, words.locale)) { sure = chat.ids }
                }
            }
            // All of Gom but what the parts above account for.
            val other = (read.phone.gom - read.cache - read.files.sumOf { it.bytes }).coerceAtLeast(0)
            Part(words.settings.filesOtherData, room(other, words.locale), words.settings.filesOtherNote) {}
            SectionTitle(words.settings.filesMost)
            Segments(MEDIA_CHOICES.map { it to room(it, words.locale) }, most) { choice ->
                most = choice
                then {
                    gom.kept.mediaMost = choice
                    gom.media.trim()
                }
            }
        }
        Asking()
    }
}

/** Gom, the other apps and the free room, to scale, and Gom's share in words. */
@Composable
private fun Share(phone: PhoneRoom) {
    val words = LocalWords.current
    val look = LocalLook.current
    val total = phone.total.coerceAtLeast(1)
    val percent = phone.gom * 100.0 / total
    val said = if (percent < 1) "<1" else Math.round(percent).toString()
    val others = (phone.total - phone.free - phone.gom).coerceAtLeast(0)
    BasicText(words.settings.filesShare(room(phone.gom, words.locale), said), style = style(look.pair.text, 20, FontWeight.Bold))
    Row(Modifier.fillMaxWidth().height(12.dp).clip(RoundedCornerShape(6.dp)).background(look.colour(look.pair.tint))) {
        // A sliver is still seen.
        Box(Modifier.weight((percent / 100).toFloat().coerceAtLeast(0.01f)).fillMaxSize().background(look.colour(look.pair.btn)))
        Box(Modifier.weight((others.toFloat() / total).coerceAtLeast(0.01f)).fillMaxSize().background(look.colour(look.pair.edge)))
        Box(Modifier.weight((phone.free.toFloat() / total).coerceAtLeast(0.01f)))
    }
    Row(horizontalArrangement = Arrangement.spacedBy(16.dp)) {
        for ((colour, name) in listOf(look.pair.btn to words.settings.filesGom, look.pair.edge to words.settings.filesOthers,
            look.pair.tint to words.settings.filesFree)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Box(Modifier.size(10.dp).clip(RoundedCornerShape(5.dp)).background(look.colour(colour)))
                BasicText(name, style = style(look.pair.muted, 13))
            }
        }
    }
}

/** A card of one part: its name and size, what it is, and what can be done with it. */
@Composable
private fun Part(title: String, size: String, note: String?, act: @Composable () -> Unit) {
    val look = LocalLook.current
    Column(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)).background(look.colour(look.pair.surface)).padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            BasicText(title, style = style(look.pair.text, 16, FontWeight.SemiBold))
            BasicText(size, style = style(look.pair.muted, 16))
        }
        note?.let { Hint(it) }
        act()
    }
}

/** What a file is called: its name, or for one whose name says nothing to a person, what it is. */
private fun called(words: Words, file: Attached?): String = when {
    file == null -> words.common.file
    file.kind == "image" -> words.common.picture
    file.kind == "video" -> words.common.video
    else -> file.name?.let { if (isVoice(it)) words.settings.filesVoice else it } ?: words.common.file
}

/** One large file: whether it is chosen, its small picture where there is one, what it is, from where and when, and its size. */
@Composable
private fun BigRow(gom: Gom, file: KeptFile, told: Told?, chat: String?, chosen: Boolean, choose: () -> Unit) {
    val words = LocalWords.current
    val look = LocalLook.current
    val kind = told?.file?.kind
    val picture by produceState<Bitmap?>(null, file.id, kind) {
        value = withContext(Dispatchers.IO) {
            // An encrypted one is opened with what its message said of it; only pictures and videos have a small one.
            if (kind == "image" || kind == "video") gom.attachments.load(file.id, small = true)
            else gom.media.get(gom.media.attached(file.id, "thumb"))?.bytes?.use { BitmapFactory.decodeStream(it) }
        }
    }
    Row(
        Modifier.fillMaxWidth().heightIn(min = 64.dp).toggleable(chosen, role = Role.Checkbox) { choose() }.padding(12.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        val box = RoundedCornerShape(6.dp)
        Box(Modifier.size(22.dp).clip(box).background(look.colour(if (chosen) look.pair.btn else look.pair.surface))
            .border(2.dp, look.colour(if (chosen) look.pair.btn else look.pair.edge), box), contentAlignment = Alignment.Center) {
            if (chosen) Icon(look.colour(Colours.onBtn), "M5 12l5 5L20 7", size = 16.dp)
        }
        Box(Modifier.size(48.dp).clip(RoundedCornerShape(8.dp)).background(look.colour(look.pair.tint)), contentAlignment = Alignment.Center) {
            picture?.let { Image(it.asImageBitmap(), null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop) }
                ?: Icon(look.colour(look.pair.muted), "M7 3h7l5 5v13H7z", "M14 3v5h5", size = 22.dp)
        }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            BasicText(called(words, told?.file), style = style(look.pair.text, 16), maxLines = 1, overflow = TextOverflow.Ellipsis)
            val at = told?.let { listTime(it.at, System.currentTimeMillis(), ZoneId.systemDefault(), words) }
            val from = listOfNotNull(chat, at).joinToString(" · ")
            if (from.isNotEmpty()) BasicText(from, style = style(look.pair.muted, 13), maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        BasicText(room(file.bytes, words.locale), style = style(look.pair.muted, 14))
    }
}
