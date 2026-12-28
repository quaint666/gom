package io.github.quaint666.gom.core.screens

import android.app.DatePickerDialog
import androidx.activity.compose.BackHandler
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
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import io.github.quaint666.gom.core.owner.ManageApi
import io.github.quaint666.gom.core.owner.Storage
import io.github.quaint666.gom.core.owner.TrimRule
import io.github.quaint666.gom.core.owner.Trimmed
import io.github.quaint666.gom.shared.Words
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import java.util.Locale

/** The word the owner types to clean up; the server checks the same. */
private const val CONFIRM = "Delete"

private const val FILES_CLEANUP = "files"
private const val MESSAGES_CLEANUP = "messages"

/** Asks for a day no later than today; what a test answers in the calendar's place. */
internal val LocalDayPicker = staticCompositionLocalOf<((picked: (LocalDate) -> Unit) -> Unit)?> { null }

/** The end of [day] where the owner is, as the server takes it: the day itself is cleaned up too. */
internal fun dayEnd(day: LocalDate, zone: ZoneId): String = day.plusDays(1).atStartOfDay(zone).toInstant().toString()

private fun counted(words: Words, found: Trimmed) = words.storage.counted(found.pictures.count, size(found.pictures.bytes),
    found.videos.count, size(found.videos.bytes), found.files.count, size(found.files.bytes))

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
    val storage = listed(api) { api.storage() }
    var cleanup by rememberSaveable { mutableStateOf<String?>(null) }
    var deleting by rememberSaveable { mutableStateOf<String?>(null) }

    cleanup?.let { which ->
        BackHandler { cleanup = null }
        CleanUp(api, storage.value, messages = which == MESSAGES_CLEANUP, back = { cleanup = null }, done = { storage.again() })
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
        for (group in kept.groups) key(group.id) {
            val empty = group.members == 0
            Line(listOfNotNull(group.title ?: words.storage.group, words.storage.nobodyLeft.takeIf { empty }).joinToString(" · "),
                words.storage.groupLine(group.members, group.messages, words.storage.sent(group.files, size(group.bytes)))) {
                if (!empty) return@Line
                if (deleting == group.id) {
                    DangerButton(words.storage.deleteForGood, solid = true, enabled = !acting.busy) {
                        deleting = null
                        acting.act({ api.deleteEmptyGroup(group.id) }) { storage.again() }
                    }
                    Button(words.common.cancel, secondary = true) { deleting = null }
                } else Button(words.storage.deleteGroup, secondary = true) { deleting = group.id }
            }
        }
        SectionTitle(words.storage.direct)
        Line(words.storage.directChats(kept.directChats),
            words.storage.directLine(kept.directMessages, words.storage.sent(kept.directFiles, size(kept.directBytes))))
        Hint(words.storage.directNote)
        SectionTitle(words.storage.bySender)
        if (kept.people.isEmpty()) Hint(words.storage.noSender)
        for (person in kept.people) key(person.gomId) {
            Line(listOfNotNull(person.displayName, words.storage.deleted.takeIf { person.deleted }).joinToString(" · "),
                "@${person.gomId} · ${words.storage.sent(person.files, size(person.bytes))}")
        }
        SectionTitle(words.storage.cleanUp)
        SettingsRow(words.storage.trimFiles) { cleanup = FILES_CLEANUP }
        SettingsRow(words.storage.trimMessages) { cleanup = MESSAGES_CLEANUP }
    }
}

@Composable
private fun Totalled(kept: Storage) {
    val words = LocalWords.current
    val free = kept.diskFree
    val total = kept.diskTotal
    if (free != null && total != null) Line(words.storage.disk, words.storage.diskFree(size(free), size(total)))
    kept.folder?.let { Line(words.storage.folder, size(it)) }
    Line(words.storage.database, size(kept.database))
    Line(words.storage.picturesSent, "${kept.pictures.count} · ${size(kept.pictures.bytes)}")
    Line(words.storage.videosSent, "${kept.videos.count} · ${size(kept.videos.bytes)}")
    Line(words.storage.filesSent, "${kept.files.count} · ${size(kept.files.bytes)}")
    Hint(words.storage.folderNote)
}

@Composable
private fun Line(label: String, value: String, more: @Composable () -> Unit = {}) {
    val look = LocalLook.current
    OwnerCard {
        BasicText(label, style = style(look.pair.text, 16, FontWeight.SemiBold))
        Hint(value)
        more()
    }
}

/**
 * A clean-up: the choices, what they would delete, the word typed, the delete. Changing a choice drops what was found, so what
 * is confirmed is always what was shown.
 */
@Composable
private fun CleanUp(api: ManageApi, storage: Storage?, messages: Boolean, back: () -> Unit, done: () -> Unit) {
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

    SettingsPage(if (messages) words.storage.trimMessages else words.storage.trimFiles, back, words.common.back) {
        ErrorBox(acting.failure?.let { words.saySettings(it) })
        OwnerCard {
            Hint(words.storage.sentUpTo)
            Button(day?.let { LocalDate.parse(it).format(DateTimeFormatter.ofLocalizedDate(FormatStyle.MEDIUM).withLocale(Locale.forLanguageTag(language))) } ?: words.storage.sentUpTo, secondary = true) {
                pick { choose { day = it.toString() } }
            }
            if (!messages) {
                Hint(words.storage.kind)
                Options(listOf("all" to words.storage.picturesAndFiles, "image" to words.storage.picturesOnly,
                    "video" to words.storage.videosOnly, "file" to words.storage.filesOnly), kind) { choose { kind = it } }
            }
            Hint(words.storage.where)
            Options(listOf("all" to words.storage.everywhere, "direct" to words.storage.allDirect) +
                storage?.groups.orEmpty().map { it.id to words.storage.inGroup(it.title ?: words.storage.group) }, where) {
                choose { where = it }
            }
            if (where == "all") Tick(words.storage.includeAnnouncements, announcements) { choose { announcements = it } }
            if (!messages) Field(words.storage.largerThan, least, ContentType("off"), KeyboardType.Decimal, hint = words.storage.anySize)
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
}
