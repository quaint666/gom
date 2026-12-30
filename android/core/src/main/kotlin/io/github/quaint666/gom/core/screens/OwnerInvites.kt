package io.github.quaint666.gom.core.screens

import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.text.font.FontWeight
import io.github.quaint666.gom.core.number
import io.github.quaint666.gom.core.owner.Invite
import io.github.quaint666.gom.core.owner.ManageApi
import io.github.quaint666.gom.core.owner.OwnerGroup

/** What the owner may choose for a new link: how many days it works, and how many it lets in (0 is any number). */
private val DAYS = listOf(1, 7, 30)
private val USES = listOf(1, 10, 0)

/** Make a link for joining, and see the links made, each with who came (OWN-1). */
@Composable
internal fun InvitesPart(api: ManageApi, groups: () -> List<OwnerGroup>?, origin: String, limits: Map<String, Any>, back: () -> Unit) {
    val words = LocalWords.current
    val acting = rememberActing()
    val invites = listed(api.held, "invites") { api.invites() }
    val mine = listed(api.held, "groups") { io.github.quaint666.gom.core.owner.Read.Got(groups().orEmpty()) }
    var days by rememberSaveable { mutableIntStateOf(limits.number("inviteDefaultDays").takeIf { it in DAYS } ?: DAYS[1]) }
    var uses by rememberSaveable { mutableIntStateOf(limits.number("inviteDefaultUses").takeIf { it in USES } ?: USES[0]) }
    var group by rememberSaveable { mutableStateOf<String?>(null) }
    var past by rememberSaveable { mutableStateOf(false) }
    var revoking by rememberSaveable { mutableStateOf<String?>(null) }
    var menu by rememberSaveable { mutableStateOf<String?>(null) }
    var picking by rememberSaveable { mutableStateOf(false) }
    // Never saved: the link lets whoever holds it in.
    var made by remember { mutableStateOf<Pair<String, String>?>(null) }

    SettingsPage(words.owner.invites, back) {
        ErrorBox((acting.failure ?: invites.failure)?.let { words.saySettings(it, limits) })
        OwnerCard {
            Label(words.owner.validFor)
            Segments(DAYS.map { it to words.owner.days(it) }, days) { days = it }
            Label(words.owner.letsIn)
            Segments(USES.map { it to if (it == 0) words.owner.anyNumber else words.owner.people(it) }, uses) { uses = it }
            val choices = mine.value.orEmpty()
            if (choices.isNotEmpty()) GroupRow(choices, group, words.owner.addToGroup) { picking = true }
            Button(words.owner.makeInvite, enabled = !acting.busy) {
                val into = choices.firstOrNull { it.id == group }
                acting.ask({ api.createInvite(days, uses, into?.id) }) { issued ->
                    val who = when (uses) {
                        0 -> words.owner.anyone
                        1 -> words.owner.onePerson
                        else -> words.owner.upTo(uses)
                    }
                    made = origin + issued.path to
                        words.owner.inviteMade(days, who) + (into?.let { " " + words.owner.inviteGroup(it.title) } ?: "")
                    invites.again()
                }
            }
        }
        made?.let { (url, note) -> LinkOnce(url, note) }
        val all = invites.value
        if (all == null) {
            Waiting(invites)
            return@SettingsPage
        }
        val (active, over) = all.partition { it.status == "active" }
        if (active.isEmpty()) Hint(words.owner.noActive)
        if (active.isNotEmpty()) NavGroup {
            for (invite in active) key(invite.id) { InviteRow(invite) { menu = invite.id } }
        }
        if (over.isNotEmpty()) {
            Fold(words.owner.pastLinks(over.size), past) { past = !past }
            if (past) NavGroup { for (invite in over) key(invite.id) { InviteRow(invite, more = null) } }
        }
    }
    if (picking) GroupChoice(mine.value.orEmpty(), group, words.owner.addToGroup, { picking = false }) { group = it }
    menu?.let { id ->
        Sheet(words.owner.inviteOptions, { menu = null }, menu = true) {
            Choice(words.owner.revokeInvite) {
                menu = null
                revoking = id
            }
        }
    }
    revoking?.let { id ->
        Asked(words.owner.revokeQ, words.owner.revokeEffect, words.owner.revokeAct, words.common.cancel, { revoking = null }) {
            revoking = null
            acting.act({ api.revoke(id) }) { invites.again() }
        }
    }
}

@Composable
private fun InviteRow(invite: Invite, more: (() -> Unit)?) {
    val words = LocalWords.current
    val language = LocalLanguage.current
    val status = when (invite.status) {
        "active" -> words.owner.active
        "full" -> words.owner.full
        "revoked" -> words.owner.revoked
        else -> words.owner.expired
    }
    val ends = if (invite.status == "expired") words.owner.hasExpired else words.owner.expires(dated(invite.expiresAt, language))
    ListRow(more = { if (more != null) Dots(words.owner.inviteOptions, more) }) {
        RowName(status)
        Small(words.owner.inviteLine(invite.uses, invite.maxUses?.toString() ?: "∞", dated(invite.createdAt, language), ends))
        invite.group?.let { Small(words.owner.intoGroup(it)) }
        if (invite.members.isNotEmpty()) Small(words.owner.joined(invite.members.joinToString(", ")))
    }
}
