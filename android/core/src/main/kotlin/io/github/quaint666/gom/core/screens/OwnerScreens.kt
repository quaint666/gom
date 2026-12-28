package io.github.quaint666.gom.core.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import io.github.quaint666.gom.core.Doors
import io.github.quaint666.gom.core.Failure
import io.github.quaint666.gom.core.number
import io.github.quaint666.gom.core.owner.ContactMessage
import io.github.quaint666.gom.core.owner.JoinRequest
import io.github.quaint666.gom.core.owner.JoinRequests
import io.github.quaint666.gom.core.owner.ManageApi
import io.github.quaint666.gom.core.owner.OwnerApi
import io.github.quaint666.gom.core.owner.OwnerGroup
import io.github.quaint666.gom.core.owner.Read
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject

internal const val REQUESTS = "requests"
internal const val CONTACT = "contact"
internal const val OWNER_INVITES = "invites"
internal const val OWNER_MEMBERS = "members"
internal const val OWNER_PACKS = "packs"
internal const val OWNER_REPORTS = "reports"
internal const val OWNER_STORAGE = "storage"

/** Every part of Settings that is the owner's alone. */
internal val OWNER_PARTS = setOf(REQUESTS, CONTACT, OWNER_INVITES, OWNER_MEMBERS, OWNER_PACKS, OWNER_REPORTS, OWNER_STORAGE)

/** An owner's act as [Sending] reads an answer. */
private fun answered(refused: Failure?): Doors.Answered =
    if (refused == null) Doors.Answered.Ok(JSONObject()) else Doors.Answered.Refused(refused)

/** The owner's two lists as last read. Held in memory only, never in saved state: notes and messages go no further (OWN-14). */
@Stable
internal class OwnerData(val api: OwnerApi, val manage: ManageApi) {
    /** What the menu's rows say: null until counted. */
    var invites by mutableStateOf<Int?>(null)
    var members by mutableStateOf<Int?>(null)
    var packs by mutableStateOf<Int?>(null)
    var reports by mutableStateOf<Int?>(null)

    suspend fun count() {
        suspend fun <T> got(ask: () -> Read<T>): T? = withContext(Dispatchers.IO) { (ask() as? Read.Got)?.value }
        got { manage.invites() }?.let { all -> invites = all.count { it.status == "active" } }
        got { manage.members() }?.let { all -> members = all.count { !it.deleted } }
        got { manage.packs() }?.let { packs = it.size }
        got { manage.reports() }?.let { reports = it.size }
    }

    var requests by mutableStateOf<JoinRequests?>(null)
    var requestsFailure by mutableStateOf<Failure?>(null)
    var groups by mutableStateOf(emptyList<OwnerGroup>())
    var contacts by mutableStateOf<List<ContactMessage>?>(null)
    var contactsFailure by mutableStateOf<Failure?>(null)

    suspend fun loadRequests() {
        when (val read = withContext(Dispatchers.IO) { api.requests() }) {
            is Read.Got -> { requests = read.value; requestsFailure = null }
            is Read.Refused -> requestsFailure = read.failure
        }
        withContext(Dispatchers.IO) { api.groups() }?.let { groups = it }
    }

    suspend fun loadContacts() {
        when (val read = withContext(Dispatchers.IO) { api.contacts() }) {
            is Read.Got -> { contacts = read.value; contactsFailure = null }
            is Read.Refused -> contactsFailure = read.failure
        }
    }
}

/**
 * One of the owner's two screens. A member is never brought here (SET-3): the caller shows the menu instead, and this asks
 * the server for nothing until the person is known to be the owner. Without two-step sign-in the screen says so (OWN-11).
 */
@Composable
internal fun OwnerPart(part: String, settings: SettingsData, owner: OwnerData, back: () -> Unit, account: () -> Unit) {
    val words = LocalWords.current
    val title = if (part == REQUESTS) words.owner.signUp else words.owner.contactHeading
    OwnerGate(title, settings, back, account) {
        if (part == REQUESTS) RequestsPart(owner, back) else ContactPart(owner, settings.limits.number("contactKeepDays"), back)
    }
}

/**
 * [content] for the owner alone, and only with two-step sign-in on, which the screen says otherwise (OWN-11). Nothing is asked
 * of the server until this person is known to be the owner (SET-3).
 */
@Composable
internal fun OwnerGate(title: String, settings: SettingsData, back: () -> Unit, account: () -> Unit, content: @Composable () -> Unit) {
    val words = LocalWords.current
    val profile = settings.profile
    if (profile == null) {
        // Come back to after Android ended the app: who this is has to be heard again first.
        var again by remember { mutableIntStateOf(0) }
        var unanswered by remember { mutableStateOf(false) }
        LaunchedEffect(again) {
            unanswered = false
            val heard = withContext(Dispatchers.IO) { settings.api.profile() }
            if (heard == null) unanswered = true else settings.profile = heard
        }
        SettingsPage(title, back) {
            if (unanswered) {
                ErrorBox(words.errors.network)
                Button(words.common.retry) { again++ }
            } else Hint(words.common.loading)
        }
        return
    }
    if (!profile.owner) return
    if (!profile.twoStep) {
        SettingsPage(title, back) {
            Note(words.settings.ownerNeedsTwoStep)
            Button(words.settings.ownerNeedsTwoStepGo, act = account)
        }
        return
    }
    content()
}

/** Whether asking to join is open, and who asked: waiting, then refused, folded away (OWN-12, INV-9). */
@Composable
private fun RequestsPart(data: OwnerData, back: () -> Unit) {
    val words = LocalWords.current
    val sending = rememberSending()
    val scope = rememberCoroutineScope()
    var into by rememberSaveable { mutableStateOf<String?>(null) }
    var refusing by rememberSaveable { mutableStateOf<String?>(null) }
    var unfolded by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(data) { data.loadRequests() }

    fun reload() {
        scope.launch { data.loadRequests() }
    }

    /** One act; then the list is read again, whether the server took it or not. [done] changes what is shown at once. */
    fun act(request: () -> Failure?, done: () -> Unit) {
        sending.send({ answered(request()) }, stay = true, refused = { reload(); false }) {
            done()
            reload()
        }
    }

    SettingsPage(words.owner.signUp, back) {
        ErrorBox((sending.failure ?: data.requestsFailure)?.let { words.saySettings(it) })
        val list = data.requests
        if (list == null) {
            if (data.requestsFailure == null) Hint(words.common.loading) else Button(words.common.retry, act = ::reload)
            return@SettingsPage
        }
        Toggle(words.owner.openSignUp, list.open) { open ->
            if (!sending.busy) {
                data.requests = list.copy(open = open)
                // Refused: the switch goes back (UX-14).
                sending.send({ answered(data.api.setOpen(open)) }, stay = true, refused = { data.requests = list; false }) {}
            }
        }

        fun without(gomId: String) {
            data.requests = data.requests?.let { now -> now.copy(requests = now.requests.filterNot { it.gomId == gomId }) }
        }

        @Composable
        fun row(request: JoinRequest) {
            key(request.gomId) { RequestCard(
                request, asking = refusing == request.gomId, busy = sending.busy,
                approve = {
                    // A group chosen before and no longer the owner's to add to is left out.
                    val group = into?.takeIf { chosen -> data.groups.any { it.id == chosen } }
                    act({ data.api.approve(request.gomId, group) }) { without(request.gomId) }
                },
                ask = { refusing = if (it) request.gomId else null },
                refuse = {
                    refusing = null
                    act({ data.api.refuse(request.gomId) }) {}
                },
                delete = { act({ data.api.delete(request.gomId) }) { without(request.gomId) } },
            ) }
        }

        val (refused, waiting) = list.requests.partition { it.refused }
        if (waiting.isNotEmpty() || list.open) {
            SectionTitle(words.owner.waitingCount(waiting.size))
            if (waiting.isEmpty()) Hint(words.owner.noneWaiting)
            else if (data.groups.isNotEmpty()) Groups(data.groups, into) { into = it }
            for (request in waiting) row(request)
        }
        if (refused.isNotEmpty()) {
            SettingsRow(words.owner.refusedCount(refused.size)) { unfolded = !unfolded }
            if (unfolded) for (request in refused) row(request)
        }
    }
}

/** The group a person approved is also put in, or none (INV-10, UX-16). */
@Composable
internal fun Groups(groups: List<OwnerGroup>, chosen: String?, caption: String? = LocalWords.current.owner.approveInto,
    choose: (String?) -> Unit) {
    val words = LocalWords.current
    val current = chosen?.takeIf { id -> groups.any { it.id == id } }
    caption?.let { Hint(it) }
    Options(listOf<Pair<String?, String>>(null to words.owner.noGroup) + groups.map { it.id to it.title }, current, choose)
}

/** One of a list, the one chosen ticked. */
@Composable
internal fun <T> Options(options: List<Pair<T, String>>, current: T, choose: (T) -> Unit) {
    val look = LocalLook.current
    Column(Modifier.fillMaxWidth().selectableGroup()) {
        for ((value, title) in options) {
            val on = value == current
            BasicText(
                if (on) "✓ $title" else title,
                Modifier.fillMaxWidth().heightIn(min = 48.dp).clip(RoundedCornerShape(8.dp))
                    .selectable(selected = on, role = Role.RadioButton) { choose(value) }.padding(horizontal = 8.dp, vertical = 12.dp),
                style = style(look.pair.text, 16, if (on) FontWeight.SemiBold else FontWeight.Normal),
            )
        }
    }
}

@Composable
internal fun OwnerCard(content: @Composable ColumnScope.() -> Unit) {
    val look = LocalLook.current
    Column(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(look.colour(look.pair.surface)).padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp), content = content,
    )
}

/** A request with all its note. Refusing asks first, in the card (UX-10). */
@Composable
private fun RequestCard(request: JoinRequest, asking: Boolean, busy: Boolean, approve: () -> Unit, ask: (Boolean) -> Unit,
    refuse: () -> Unit, delete: () -> Unit) {
    val words = LocalWords.current
    val look = LocalLook.current
    val asked = words.owner.askedAt(dated(request.requestedAt, LocalLanguage.current))
    OwnerCard {
        BasicText(request.displayName, style = style(look.pair.text, 16, FontWeight.SemiBold))
        BasicText("@${request.gomId} · $asked", style = style(look.pair.muted, 14))
        BasicText(request.note, style = style(look.pair.text, 16))
        if (asking) {
            Hint(words.owner.refuseAsk(request.displayName))
            DangerButton(words.owner.refuse, solid = true, enabled = !busy, act = refuse)
            Button(words.common.no, secondary = true) { ask(false) }
        } else {
            Button(words.owner.approve, enabled = !busy, act = approve)
            if (request.refused) Button(words.owner.remove, secondary = true, enabled = !busy, act = delete)
            else DangerButton(words.owner.refuse, solid = false, enabled = !busy) { ask(true) }
        }
    }
}

/** What people wrote in the privacy page's form, newest first, each with how to answer (OWN-13). Deleting asks first. */
@Composable
private fun ContactPart(data: OwnerData, keepDays: Int, back: () -> Unit) {
    val words = LocalWords.current
    val sending = rememberSending()
    val scope = rememberCoroutineScope()
    var asking by rememberSaveable { mutableStateOf<String?>(null) }
    LaunchedEffect(data) { data.loadContacts() }

    fun reload() {
        scope.launch { data.loadContacts() }
    }

    SettingsPage(words.owner.contactHeading, back) {
        ErrorBox((sending.failure ?: data.contactsFailure)?.let { words.saySettings(it) })
        if (keepDays > 0) Hint(words.owner.contactNote(keepDays))
        val messages = data.contacts
        when {
            messages == null ->
                if (data.contactsFailure == null) Hint(words.common.loading) else Button(words.common.retry, act = ::reload)
            messages.isEmpty() -> Hint(words.owner.noContact)
            else -> for (message in messages) key(message.id) {
                MessageCard(message, asking = asking == message.id, busy = sending.busy, ask = { asking = if (it) message.id else null }) {
                    asking = null
                    sending.send({ answered(data.api.deleteContact(message.id)) }, stay = true, refused = { reload(); false }) {
                        data.contacts = data.contacts?.filterNot { it.id == message.id }
                        reload()
                    }
                }
            }
        }
    }
}

@Composable
private fun MessageCard(message: ContactMessage, asking: Boolean, busy: Boolean, ask: (Boolean) -> Unit, delete: () -> Unit) {
    val words = LocalWords.current
    val look = LocalLook.current
    val at = dated(message.createdAt, LocalLanguage.current)
    OwnerCard {
        // Selectable, as on the web: the way to answer is there to be copied.
        SelectionContainer {
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                BasicText(listOfNotNull(at, message.replyTo?.let { words.owner.contactReply(it) }).joinToString(" · "),
                    style = style(look.pair.muted, 14))
                BasicText(message.body, style = style(look.pair.text, 16))
            }
        }
        if (asking) {
            BasicText(words.owner.letterQ, style = style(look.pair.text, 16, FontWeight.SemiBold))
            Hint(words.owner.letterEffect)
            DangerButton(words.owner.letterAct, solid = true, enabled = !busy, act = delete)
            Button(words.common.cancel, secondary = true) { ask(false) }
        } else {
            DangerButton(words.owner.remove, solid = false, enabled = !busy) { ask(true) }
        }
    }
}
