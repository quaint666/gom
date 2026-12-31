package io.github.quaint666.gom.core.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.input.clearText
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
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
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleResumeEffect
import io.github.quaint666.gom.core.Doors
import io.github.quaint666.gom.core.Gom
import io.github.quaint666.gom.core.settings.Notice
import io.github.quaint666.gom.core.settings.SettingsApi
import io.github.quaint666.gom.shared.Words
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

private fun Words.of(notice: Notice): String? = with(accountNotices) {
    when (notice.kind) {
        "sign_in" -> sign_in(notice.device)
        "password_changed" -> password_changed
        "password_reset" -> password_reset
        "two_step_on" -> two_step_on
        "two_step_off" -> two_step_off
        "reset_link" -> reset_link
        "encryption_device" -> encryption_device(notice.device)
        "keys_replaced" -> keys_replaced(notice.device)
        "recovery_key_changed" -> recovery_key_changed(notice.device)
        else -> null
    }
}

/**
 * The cards about the person's own account, over the chat list (ACC-25, ACC-26, ACC-28). Looked for on coming to the front and
 * again when [told] changes (the server says there is news). "Not me" ends the new session and leads to the password through
 * [changePassword].
 */
@Composable
fun AccountNotices(gom: Gom, told: Int, changePassword: () -> Unit) = AccountNotices(rememberAccountNotices(gom, told), changePassword)

/** The cards' own copy of what there is to tell, held above the list they stand in, which may be drawn anew. */
internal class AccountNoticesState(val api: SettingsApi) {
    var notices by mutableStateOf(emptyList<Notice>())
    /** The sign-ins have been opened from their one card (ACC-43). */
    var opened by mutableStateOf(false)
}

/** Asks for the notices when the screen comes to the front and when [told] changes. */
@Composable
internal fun rememberAccountNotices(gom: Gom, told: Int): AccountNoticesState {
    val state = remember(gom) { AccountNoticesState(SettingsApi(gom.http)) }
    var resumed by remember { mutableIntStateOf(0) }
    LifecycleResumeEffect(state) {
        resumed++
        onPauseOrDispose {}
    }
    // Read here, not in the effect: one begun before the screen was in front would see the count already raised, ask, and be
    // followed by another for that count (PLT-57).
    val front = resumed
    LaunchedEffect(state, told, front) {
        if (front == 0) return@LaunchedEffect
        // A failure is ignored: the cards come with the next look.
        withContext(Dispatchers.IO) { state.api.notices() }?.let { state.notices = it }
    }
    return state
}

@Composable
internal fun AccountNotices(state: AccountNoticesState, changePassword: () -> Unit) {
    val all = state.notices
    // Two or more new sign-ins are one card until opened, so that they do not push the chats off the screen (ACC-43).
    val signIns = all.count { it.kind == "sign_in" }
    val together = signIns >= 2 && !state.opened
    if (together) SignInsCard(signIns) { state.opened = true }
    for (notice in if (together) all.filterNot { it.kind == "sign_in" } else all) {
        key(notice.id) {
            NoticeCard(state.api, notice, dismissed = { state.notices = state.notices.filterNot { it.id == notice.id } }, changePassword)
        }
    }
}

/** How many new sign-ins there are, and the way to each. Nothing here answers them: each is answered on its own. */
@Composable
private fun SignInsCard(count: Int, open: () -> Unit) {
    val words = LocalWords.current
    CardFrame {
        BasicText(words.accountNotices.signIns(count), style = style(LocalLook.current.pair.text, 14))
        Button(words.accountNotices.show, act = open)
    }
}

/** The frame a card about the account stands in. */
@Composable
private fun CardFrame(content: @Composable ColumnScope.() -> Unit) {
    val look = LocalLook.current
    Column(
        Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 6.dp).clip(RoundedCornerShape(12.dp))
            .background(look.colour(look.pair.card)).padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp), content = content,
    )
}

/** One thing that happened to the account. A new sign-in is answered; anything else is only seen. */
@Composable
private fun NoticeCard(api: SettingsApi, notice: Notice, dismissed: () -> Unit, changePassword: () -> Unit) {
    val words = LocalWords.current
    val look = LocalLook.current
    val language = LocalLanguage.current
    val sending = rememberSending()
    val scope = rememberCoroutineScope()
    var asking by rememberSaveable { mutableStateOf(false) }
    var shown by rememberSaveable { mutableStateOf(false) }
    val password = rememberTextFieldState()
    val said = words.of(notice) ?: return
    CardFrame {
        BasicText("$said, ${dated(notice.at, language)}", style = style(look.pair.text, 14))
        ErrorBox(sending.failure?.let { words.saySettings(it) })
        if (asking) {
            Hint(words.accountNotices.askPassword)
            PasswordField(words.account.password, password, new = false, shown = shown, toggle = { shown = !shown })
            DangerButton(words.accountNotices.end, solid = true, enabled = !sending.busy) {
                if (password.text.isNotEmpty()) sending.send({ api.notMe(notice.id, password.text.toString()) }) {
                    dismissed()
                    changePassword()
                }
            }
            Button(words.common.cancel, secondary = true) {
                asking = false
                password.clearText()
                sending.failure = null
            }
        } else {
            fun ok() {
                scope.launch {
                    val answer = withContext(Dispatchers.IO) { api.dismissNotice(notice.id) }
                    if (answer is Doors.Answered.Ok) dismissed()
                }
            }
            if (notice.kind == "sign_in") {
                Button(words.accountNotices.itWasMe, act = ::ok)
                Button(words.accountNotices.notMe, secondary = true) { asking = true }
            } else {
                Button(words.accountNotices.ok, act = ::ok)
            }
        }
    }
}
