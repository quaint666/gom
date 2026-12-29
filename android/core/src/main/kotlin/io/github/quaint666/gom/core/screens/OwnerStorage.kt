package io.github.quaint666.gom.core.screens

import android.app.DatePickerDialog
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.input.clearText
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import io.github.quaint666.gom.shared.Colours
import io.github.quaint666.gom.core.owner.ManageApi
import io.github.quaint666.gom.core.owner.Storage
import io.github.quaint666.gom.core.owner.TrimRule
import io.github.quaint666.gom.core.owner.Trimmed
import io.github.quaint666.gom.shared.Words
import java.time.LocalDate
import java.time.ZoneId
import java.time.chrono.IsoChronology
import java.time.format.DateTimeFormatter
import java.time.format.DateTimeFormatterBuilder
import java.time.format.FormatStyle
import java.util.Locale

/** The word the owner types to clean up; the server checks the same. */
private const val CONFIRM = "Delete"

private val PICTURES_ICON = NavIcon(Colours.kindApp, *NavIcons.media.strokes)
private val TRASH_ICON = NavIcon(Colours.kindApp, "M5 7h14", "M10 7V5h4v2", "M7 7l1 13h8l1-13", "M10 11v5M14 11v5")

private const val FILES_CLEANUP = "files"
private const val MESSAGES_CLEANUP = "messages"

/** Asks for a day no later than today; what a test answers in the calendar's place. */
internal val LocalDayPicker = staticCompositionLocalOf<((picked: (LocalDate) -> Unit) -> Unit)?> { null }

/** The end of [day] where the owner is, as the server takes it: the day itself is cleaned up too. */
internal fun dayEnd(day: LocalDate, zone: ZoneId): String = day.plusDays(1).atStartOfDay(zone).toInstant().toString()

private fun counted(words: Words, found: Trimmed) = words.storage.counted(found.pictures.count, size(found.pictures.bytes, words.locale),
    found.videos.count, size(found.videos.bytes, words.locale), found.files.count, size(found.files.bytes, words.locale))

private fun nothing(found: Trimmed) = found.pictures.count + found.videos.count + found.files.count == 0

/**
 * What Gom keeps: the disk, the database, pictures and files by group, one-to-one chats only together, and by person (OWN-2). A
 * group nobody is in can be deleted after a second tap (OWN-3), and old files and old messages cleaned up, each on a screen of
 * its own.
 */
@Composable
internal fun StoragePart(api: ManageApi, back: () -> Unit) {
    val words = LocalWords.current
    val acting = rememberActing()
    val storage = listed(api.held, "storage") { api.storage() }
    var cleanup by rememberSaveable { mutableStateOf<String?>(null) }
    var deleting by rememberSaveable { mutableStateOf<String?>(null) }

    cleanup?.let { which ->
        BackHandler { cleanup = null }
        CleanUp(api, storage.value, messages = which == MESSAGES_CLEANUP, leave = back, back = { cleanup = null },
            done = { storage.again() })
        return
    }
    SettingsPage(words.storage.title, back) {
        ErrorBox((acting.failure ?: storage.failure)?.let { words.saySettings(it) })
        val kept = storage.value
        if (kept == null) {
            Waiting(storage)
            return@SettingsPage
        }
        Totalled(kept)
        SectionTitle(words.storage.groups)
        if (kept.groups.isEmpty()) Hint(words.storage.noGroup)
        if (kept.groups.isNotEmpty()) NavGroup {
            for (group in kept.groups) key(group.id) {
                val empty = group.members == 0
                ListRow {
                    RowName(group.title ?: words.storage.group, words.storage.nobodyLeft.takeIf { empty })
                    Small(words.storage.groupLine(group.members, group.messages, words.storage.sent(group.files, size(group.bytes, words.locale))))
                    if (empty) Row(Modifier.padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        if (deleting == group.id) {
                            SmallAct(words.storage.deleteForGood, danger = true, enabled = !acting.busy) {
                                deleting = null
                                acting.act({ api.deleteEmptyGroup(group.id) }) { storage.again() }
                            }
                            SmallAct(words.common.cancel) { deleting = null }
                        } else SmallAct(words.storage.deleteGroup) { deleting = group.id }
                    }
                }
            }
        }
        SectionTitle(words.storage.direct)
        NavGroup {
            Line(words.storage.directChats(kept.directChats),
                words.storage.directLine(kept.directMessages, words.storage.sent(kept.directFiles, size(kept.directBytes, words.locale))))
        }
        Hint(words.storage.directNote)
        SectionTitle(words.storage.bySender)
        if (kept.people.isEmpty()) Hint(words.storage.noSender)
        else NavGroup {
            for (person in kept.people) key(person.gomId) {
                ListRow {
                    RowName(person.displayName, words.storage.deleted.takeIf { person.deleted })
                    Small("@${person.gomId} · ${words.storage.sent(person.files, size(person.bytes, words.locale))}")
                }
            }
        }
        SectionTitle(words.storage.cleanUp)
        NavGroup {
            NavRow(PICTURES_ICON, words.storage.trimFiles) { cleanup = FILES_CLEANUP }
            NavRow(TRASH_ICON, words.storage.trimMessages) { cleanup = MESSAGES_CLEANUP }
        }
    }
}

@Composable
private fun Totalled(kept: Storage) {
    val words = LocalWords.current
    val free = kept.diskFree
    val total = kept.diskTotal
    NavGroup {
        if (free != null && total != null) Line(words.storage.disk, words.storage.diskFree(size(free, words.locale), size(total, words.locale)))
        kept.folder?.let { Line(words.storage.folder, size(it, words.locale)) }
        Line(words.storage.database, size(kept.database, words.locale))
        Line(words.storage.picturesSent, "${kept.pictures.count} · ${size(kept.pictures.bytes, words.locale)}")
        Line(words.storage.videosSent, "${kept.videos.count} · ${size(kept.videos.bytes, words.locale)}")
        Line(words.storage.filesSent, "${kept.files.count} · ${size(kept.files.bytes, words.locale)}")
    }
    Hint(words.storage.folderNote)
}

@Composable
private fun Line(label: String, value: String) = ListRow {
    RowName(label)
    Small(value)
}

/**
 * A clean-up: the choices, what they would delete, the word typed, the delete. Changing a choice drops what was found, so what
 * is confirmed is always what was shown.
 */
@Composable
private fun CleanUp(api: ManageApi, storage: Storage?, messages: Boolean, leave: () -> Unit, back: () -> Unit, done: () -> Unit) {
    val words = LocalWords.current
    val context = LocalContext.current
    val language = LocalLanguage.current
    val acting = rememberActing()
    var day by rememberSaveable { mutableStateOf<String?>(null) }
    var kind by rememberSaveable { mutableStateOf("all") }
    var where by rememberSaveable { mutableStateOf("all") }
    var announcements by rememberSaveable { mutableStateOf(false) }
    val least = rememberTextFieldState()
    val typed = rememberTextFieldState()
    var found by remember { mutableStateOf<Pair<TrimRule, Trimmed>?>(null) }
    var removed by remember { mutableStateOf<String?>(null) }
    var picking by rememberSaveable { mutableStateOf(false) }
    val places = listOf("all" to words.storage.everywhere, "direct" to words.storage.allDirect) +
        storage?.groups.orEmpty().map { it.id to words.storage.inGroup(it.title ?: words.storage.group) }
    // The day as this phone writes dates, two digits each: what the web's date box shows.
    val dayShape = remember {
        DateTimeFormatterBuilder.getLocalizedDateTimePattern(FormatStyle.SHORT, null, IsoChronology.INSTANCE, Locale.getDefault())
            .replace(Regex("d+"), "dd").replace(Regex("M+"), "MM").replace(Regex("y+"), "yyyy")
    }

    fun rule(): TrimRule? {
        val chosen = day?.let(LocalDate::parse) ?: return null
        val megabytes = least.text.toString().trim().replace(',', '.').toDoubleOrNull()
        return TrimRule(dayEnd(chosen, ZoneId.systemDefault()), where, announcements && where == "all",
            kind.takeUnless { messages }, megabytes?.takeIf { !messages && it >= 0 }?.let { Math.round(it * 1024 * 1024) })
    }
    // What was found stands only while the choices that found it do.
    val standing = found?.takeIf { it.first.copy(before = "") == rule()?.copy(before = "") && rule()?.before == it.first.before }

    fun choose(change: () -> Unit) {
        change()
        found = null
        removed = null
        typed.clearText()
    }

    val pick = LocalDayPicker.current ?: { picked: (LocalDate) -> Unit ->
        val from = day?.let(LocalDate::parse) ?: LocalDate.now()
        DatePickerDialog(context, { _, year, month, date -> picked(LocalDate.of(year, month + 1, date)) },
            from.year, from.monthValue - 1, from.dayOfMonth).apply { datePicker.maxDate = System.currentTimeMillis() }.show()
    }

    val title = if (messages) words.storage.trimMessages else words.storage.trimFiles
    SettingsPage(words.storage.title, leave) {
        // The clean-up has a bar of its own under the page's, with the way back to the totals.
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(
                Modifier.size(48.dp).clip(CircleShape).clickable(role = Role.Button, onClick = back)
                    .semantics { contentDescription = words.common.back },
                contentAlignment = Alignment.Center,
            ) { Icon(LocalLook.current.colour(LocalLook.current.pair.text), "M15 5l-7 7 7 7") }
            BasicText(title, Modifier.padding(horizontal = 6.dp).semantics { heading() }, style = barTitle())
        }
        ErrorBox(acting.failure?.let { words.saySettings(it) })
        OwnerCard {
            Label(words.storage.sentUpTo)
            val chosen = day?.let { LocalDate.parse(it).format(DateTimeFormatter.ofPattern(dayShape)) }
            PressBox(words.storage.sentUpTo, chosen ?: dayShape.lowercase(), chosen != null,
                "M4 6h16v14H4z", "M4 10h16", "M8 4v4", "M16 4v4") { pick { choose { day = it.toString() } } }
            if (!messages) {
                Label(words.storage.kind)
                Segments(listOf("all" to words.storage.picturesAndFiles, "image" to words.storage.picturesOnly,
                    "video" to words.storage.videosOnly, "file" to words.storage.filesOnly), kind) { choose { kind = it } }
            }
            PickRow(words.storage.where, places.firstOrNull { it.first == where }?.second ?: words.storage.everywhere) { picking = true }
            if (where == "all") BoxedToggle(words.storage.includeAnnouncements, announcements) { choose { announcements = it } }
            if (!messages) Field(words.storage.largerThan, least, ContentType("off"), KeyboardType.Decimal, placeholder = words.storage.anySize)
            Button(words.storage.preview, secondary = true, enabled = day != null && !acting.busy) {
                val asked = rule() ?: return@Button
                removed = null
                acting.ask({ api.preview(asked, messages) }) { found = asked to it }
            }
        }
        removed?.let { Note(it) }
        val (asked, what) = standing ?: return@SettingsPage
        if (nothing(what) && (!messages || what.messages == 0)) {
            Hint(if (messages) words.storage.noMessageMatches else words.storage.noFileMatches)
            return@SettingsPage
        }
        val summary = if (messages) words.storage.messagesWith(what.messages, counted(words, what)) else counted(words, what)
        OwnerCard {
            BasicText(if (messages) words.storage.willDeleteMessages(summary, what.conversations)
                else words.storage.willDeleteFiles(summary, what.conversations), style = style(LocalLook.current.pair.text, 16))
            Hint(if (messages) words.storage.messagesNote else words.storage.filesNote)
            Field(words.storage.typeToConfirm(CONFIRM), typed, ContentType("off"), KeyboardType.Ascii)
            DangerButton(words.storage.deleteForever, solid = true, enabled = typed.text.toString() == CONFIRM && !acting.busy) {
                // The very moment previewed, so that nothing sent since is taken with it.
                acting.ask({ api.trim(asked.copy(before = what.before.ifEmpty { asked.before }), messages, CONFIRM) }) { gone ->
                    found = null
                    typed.clearText()
                    removed = if (messages) words.storage.deletedMessages(
                        words.storage.messagesWith(gone.messages, counted(words, gone)), gone.conversations)
                    else words.storage.deletedFiles(counted(words, gone), gone.conversations)
                    done()
                }
            }
        }
    }
    if (picking) ChoiceSheet(words.storage.where, places, where, { picking = false }) { choose { where = it } }
}
