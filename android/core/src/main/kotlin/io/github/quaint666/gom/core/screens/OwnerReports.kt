package io.github.quaint666.gom.core.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import io.github.quaint666.gom.shared.Colours
import io.github.quaint666.gom.core.number
import io.github.quaint666.gom.core.owner.ManageApi
import io.github.quaint666.gom.core.owner.Report
import io.github.quaint666.gom.core.owner.ReportLine
import io.github.quaint666.gom.shared.Words

private const val REMOVE = "remove"
private const val LOCK = "lock"
private const val CLOSE = "close"

/** A copied message's line: its words, then what it carried (the files themselves are not copied). */
private fun said(words: Words, line: ReportLine): String {
    val also = listOfNotNull(
        words.reports.sticker.takeIf { line.sticker },
        line.pictures.takeIf { it > 0 }?.let { words.reports.pictures(it) },
        line.videos.takeIf { it > 0 }?.let { words.reports.videos(it) },
        line.files.takeIf { it > 0 }?.let { words.reports.files(it) },
    ).map { "[$it]" }
    return (listOf(if (line.encrypted) words.reports.encrypted else line.body) + also).filter { it.isNotEmpty() }.joinToString(" ")
}

/** What was reported, and what to do about it: take the message down, lock the account, or close the report (RPT-6, RPT-8). */
@Composable
internal fun ReportsPart(api: ManageApi, limits: Map<String, Any>, back: () -> Unit) {
    val words = LocalWords.current
    val acting = rememberActing()
    val reports = listed(api.held, "reports") { api.reports() }
    var at by rememberSaveable { mutableStateOf<String?>(null) }
    var asking by rememberSaveable { mutableStateOf<String?>(null) }

    fun ask(id: String?, what: String?) {
        at = id
        asking = what
    }

    SettingsPage(words.owner.reports, back) {
        ErrorBox((acting.failure ?: reports.failure)?.let { words.saySettings(it, limits) })
        Hint(words.reports.lead(limits.number("reportKeepDays")))
        val all = reports.value
        if (all == null) {
            Waiting(reports)
            return@SettingsPage
        }
        if (all.isEmpty()) Hint(words.reports.none)
        for (report in all) key(report.id) { ReportCard(report, busy = acting.busy) { ask(report.id, it) } }
    }

    val report = reports.value?.firstOrNull { it.id == at } ?: return
    val about = report.about
    val (question, yes) = when {
        asking == REMOVE -> words.reports.removeQ to words.reports.remove
        asking == LOCK && about != null -> words.reports.lockQ(about.displayName) to words.reports.lock
        asking == CLOSE -> words.reports.closeQ to words.reports.close
        else -> return
    }
    val what = asking
    Asked(question, "", yes, words.common.no, { ask(null, null) }) {
        ask(null, null)
        acting.act({
            when (what) {
                REMOVE -> api.removeReported(report.id)
                LOCK -> api.lock(about?.gomId.orEmpty(), true)
                else -> api.closeReport(report.id)
            }
        }) { reports.again() }
    }
}

@Composable
private fun ReportCard(report: Report, busy: Boolean, ask: (String) -> Unit) {
    val words = LocalWords.current
    val look = LocalLook.current
    val language = LocalLanguage.current
    val kind = when (report.kind) {
        "person" -> words.reports.kind.person
        "group" -> words.reports.kind.group
        else -> words.reports.kind.message
    }
    val about = report.about
    OwnerCard {
        BasicText(kind, style = style(look.pair.text, 16, FontWeight.SemiBold))
        Hint(dated(report.createdAt, language))
        BasicText(words.reports.by(report.reporter), style = style(look.pair.text, 15))
        if (about != null) {
            val named = words.reports.about("${about.displayName} (@${about.gomId})")
            BasicText(if (about.locked) "$named · ${words.reports.locked}" else named, style = style(look.pair.text, 15))
        }
        report.group?.let { BasicText(words.reports.group(it), style = style(look.pair.text, 15)) }
        report.note?.let { Note(it) }
        for (line in report.lines) {
            // The reported one is framed in red, and says that it is.
            val edge = if (line.reported) Colours.danger else look.pair.border
            Column(Modifier.fillMaxWidth().border(if (line.reported) 2.dp else 1.dp, look.colour(edge), RoundedCornerShape(8.dp))
                .padding(horizontal = 10.dp, vertical = 8.dp)) {
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                    Small("${line.sender} · ${dated(line.at, language)}")
                    if (line.reported) Tag(words.reports.reported)
                }
                BasicText(said(words, line), style = style(look.pair.text, 15))
            }
        }
        FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End),
            verticalArrangement = Arrangement.spacedBy(8.dp)) {
            if (report.canRemove) SmallAct(words.reports.remove, enabled = !busy) { ask(REMOVE) }
            if (about != null && !about.owner && !about.locked) SmallAct(words.reports.lock, enabled = !busy) { ask(LOCK) }
            SmallAct(words.reports.close, primary = true, enabled = !busy) { ask(CLOSE) }
        }
    }
}
