package io.github.quaint666.gom.core.screens

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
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
import androidx.compose.ui.unit.dp
import io.github.quaint666.gom.core.Gom
import io.github.quaint666.gom.core.MEDIA_CHOICES
import io.github.quaint666.gom.core.PhoneRoom
import io.github.quaint666.gom.core.chats.Conversation
import io.github.quaint666.gom.core.empty
import io.github.quaint666.gom.core.roomOf
import java.util.Locale
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONException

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

private data class KeptFile(val id: String, val bytes: Long, val chat: String?)

private data class ChatFiles(val title: String, val ids: Set<String>, val bytes: Long)

/** What the page says is taken, read at once. */
private data class FilesTaken(val phone: PhoneRoom, val cache: Long, val files: List<KeptFile>, val chats: List<ChatFiles>)

private fun taken(gom: Gom, user: String, phone: PhoneRoom, cache: Long): FilesTaken {
    val where = gom.chats.fileChats()
    val files = gom.media.attachments().map { (id, bytes) -> KeptFile(id, bytes, where[id]) }.sortedByDescending { it.bytes }
    val titles = titles(gom, user)
    val chats = files.groupBy { it.chat }.mapNotNull { (chat, its) ->
        titles[chat]?.let { title -> ChatFiles(title, its.map { it.id }.toSet(), its.sumOf { it.bytes }) }
    }.sortedByDescending { it.bytes }
    return FilesTaken(phone, cache + gom.media.previews(), files, chats)
}

/** The conversations' names, from the list kept on the phone. */
private fun titles(gom: Gom, user: String): Map<String, String> {
    val list = gom.chats.keptList(user) ?: return emptyMap()
    val rows = try { JSONArray(list) } catch (_: JSONException) { return emptyMap() }
    return (0 until rows.length()).mapNotNull { rows.optJSONObject(it)?.let(Conversation::of) }
        .mapNotNull { chat -> (chat.title ?: chat.peerName)?.let { chat.id to it } }.toMap()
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
                    NavGroup { big.forEach { file -> BigRow(gom, file, file.id in chosen) { chosen = if (file.id in chosen) chosen - file.id else chosen + file.id } } }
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

/** One large file: its small picture where one is kept, its size, and whether it is chosen. */
@Composable
private fun BigRow(gom: Gom, file: KeptFile, chosen: Boolean, choose: () -> Unit) {
    val words = LocalWords.current
    val look = LocalLook.current
    val picture by produceState<Bitmap?>(null, file.id) {
        value = withContext(Dispatchers.IO) {
            gom.media.get(gom.media.attached(file.id, "thumb"))?.bytes?.use { BitmapFactory.decodeStream(it) }
        }
    }
    Row(
        Modifier.fillMaxWidth().heightIn(min = 64.dp).toggleable(chosen, role = Role.Checkbox) { choose() }.padding(12.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Box(Modifier.size(48.dp).clip(RoundedCornerShape(8.dp)).background(look.colour(look.pair.tint)), contentAlignment = Alignment.Center) {
            // An encrypted one's preview is sealed and does not decode: the plain square stands for it.
            picture?.let { Image(it.asImageBitmap(), null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop) }
                ?: Icon(look.colour(look.pair.muted), "M7 3h7l5 5v13H7z", "M14 3v5h5", size = 22.dp)
        }
        BasicText(room(file.bytes, words.locale), Modifier.weight(1f), style = style(look.pair.text, 16))
        if (chosen) Icon(look.colour(look.pair.link), "M5 12l5 5L20 7")
    }
}
