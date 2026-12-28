package io.github.quaint666.gom.core.screens

import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import io.github.quaint666.gom.core.chats.matches
import io.github.quaint666.gom.core.owner.ManageApi
import io.github.quaint666.gom.core.owner.Member

/** What is asked of one member before it is done; kept when the screen turns. */
private const val MENU = "menu"
private const val LOCK = "lock"
private const val RESET = "reset"

/**
 * Everyone, or the locked ones, narrowed by what is typed, accents or not (OWN-8); a member's "…" gives a password-reset link
 * or locks and unlocks them (OWN-1). The owner and a deleted account have none (OWN-6).
 */
@Composable
internal fun MembersPart(api: ManageApi, origin: String, limits: Map<String, Any>, back: () -> Unit) {
    val words = LocalWords.current
    val acting = rememberActing()
    val members = listed(api) { api.members() }
    val typed = rememberTextFieldState()
    var locked by rememberSaveable { mutableStateOf(false) }
    var at by rememberSaveable { mutableStateOf<String?>(null) }
    var asking by rememberSaveable { mutableStateOf<String?>(null) }
    var twoStepToo by rememberSaveable { mutableStateOf(false) }
    // Never saved: the link lets whoever holds it set the password.
    var made by remember { mutableStateOf<String?>(null) }

    fun ask(gomId: String?, what: String?) {
        at = gomId
        asking = what
        twoStepToo = false
    }

    SettingsPage(words.owner.members, back) {
        ErrorBox((acting.failure ?: members.failure)?.let { words.saySettings(it, limits) })
        made?.let { LinkOnce(it, words.owner.resetMade) }
        val all = members.value
        if (all == null) {
            Waiting(members)
            return@SettingsPage
        }
        Segments(listOf(false to "${words.owner.everyone} ${all.size}",
            true to "${words.owner.disabledTag} ${all.count { it.disabled }}"), locked) { locked = it }
        SearchBox(typed, words.owner.findMembers, inset = 0.dp)
        val query = typed.text.toString()
        val shown = all.filter { (!locked || it.disabled) && (query.isBlank() || matches("${it.displayName} ${it.gomId}", query)) }
        if (shown.isEmpty()) Hint(words.owner.noMember)
        for (member in shown) key(member.gomId) {
            MemberCard(member) { ask(member.gomId, MENU) }
        }
    }

    val member = members.value?.firstOrNull { it.gomId == at } ?: return
    val close = { ask(null, null) }
    when (asking) {
        MENU -> Sheet(member.displayName, close) {
            Choice(words.owner.makeReset) { ask(member.gomId, RESET) }
            if (member.disabled) Choice(words.owner.enable) {
                close()
                acting.act({ api.lock(member.gomId, false) }) { members.again() }
            } else Choice(words.owner.disable) { ask(member.gomId, LOCK) }
        }
        LOCK -> Asked(words.owner.lockQ, "@${member.gomId} · ${words.owner.lockEffect}", words.owner.lockAct,
            words.common.cancel, close) {
            close()
            acting.act({ api.lock(member.gomId, true) }) { members.again() }
        }
        RESET -> Sheet(words.owner.resetQ, close) {
            // The sheet's title is only spoken: the question is drawn here.
            BasicText(words.owner.resetQ, style = style(LocalLook.current.pair.text, 16, FontWeight.SemiBold))
            Hint("@${member.gomId} · ${words.owner.resetEffect}")
            Tick(words.owner.resetTurnOff, twoStepToo) { twoStepToo = it }
            Button(words.owner.resetAct, enabled = !acting.busy) {
                val off = twoStepToo
                close()
                acting.ask({ api.resetLink(member.gomId, off) }) { made = origin + it.path }
            }
            Button(words.common.cancel, secondary = true, act = close)
        }
    }
}

@Composable
private fun MemberCard(member: Member, more: () -> Unit) {
    val words = LocalWords.current
    val look = LocalLook.current
    val tag = when {
        member.owner -> words.owner.ownerTag
        member.deleted -> words.owner.deletedTag
        member.disabled -> words.owner.disabledTag
        else -> null
    }
    OwnerCard {
        BasicText(listOfNotNull(member.displayName, tag).joinToString(" · "), style = style(look.pair.text, 16, FontWeight.SemiBold))
        Hint("@${member.gomId}")
        if (!member.owner && !member.deleted) Button(words.friends.optionsFor(member.displayName), secondary = true, act = more)
    }
}
