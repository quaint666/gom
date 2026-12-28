package io.github.quaint666.gom.core.screens

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.clearText
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.foundation.background
import io.github.quaint666.gom.core.Doors
import io.github.quaint666.gom.core.Failure
import io.github.quaint666.gom.core.Gom
import io.github.quaint666.gom.core.NewAccount
import io.github.quaint666.gom.core.number
import io.github.quaint666.gom.core.say
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject

/** What a link turned out to be. */
private sealed interface Looked {
    data object Loading : Looked
    data object Dead : Looked
    data class Unreachable(val failure: Failure) : Looked
    data class Live(val body: JSONObject) : Looked
}

/**
 * Asks about a link before anything is shown of it (UX-3), then draws [live]; a link that no longer works says so, with a way to
 * sign in (INV-12).
 */
@Composable
private fun LinkScreen(
    look: () -> Doors.Answered, deadTitle: String, deadNote: String, dead: Boolean, signIn: () -> Unit, foot: @Composable () -> Unit,
    live: @Composable (JSONObject) -> Unit,
) {
    var tries by remember { mutableStateOf(0) }
    var looked by remember { mutableStateOf<Looked>(Looked.Loading) }
    LaunchedEffect(tries) {
        looked = when (val answer = withContext(Dispatchers.IO) { look() }) {
            is Doors.Answered.Ok -> Looked.Live(answer.body)
            is Doors.Answered.Refused -> if (answer.failure.code == "invalid_link") Looked.Dead else Looked.Unreachable(answer.failure)
        }
    }
    val words = LocalWords.current
    val now = if (dead) Looked.Dead else looked
    when (now) {
        Looked.Loading -> Door {}
        Looked.Dead -> Door(centred = true, foot = { foot() }) {
            val colours = LocalLook.current
            Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
                Box(Modifier.size(72.dp).clip(CircleShape).background(colours.colour(colours.pair.tint)), contentAlignment = Alignment.Center) {
                    Icon(colours.colour(colours.pair.tintText), "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z", "M12 7v5l3 2", size = 34.dp)
                }
            }
            Title(deadTitle)
            Lead(deadNote, centred = true)
            Button(words.account.signIn, secondary = true, act = signIn)
        }
        is Looked.Unreachable -> Door(centred = true, foot = { foot() }) {
            ErrorBox(words.say(now.failure))
            Button(words.common.retry) {
                looked = Looked.Loading
                tries++
            }
        }
        is Looked.Live -> live(now.body)
    }
}

/** The fields of a new account, which joining and asking to join share. */
class AccountForm(val name: TextFieldState, val gomId: TextFieldState, val password: TextFieldState) {
    var shown by mutableStateOf(false)

    fun account(ticks: Pair<Boolean, Boolean>, termsVersion: String) =
        NewAccount(gomId.text.toString(), password.text.toString(), name.text.toString(), ticks.first, ticks.second, termsVersion)

    val filled: Boolean get() = gomId.text.isNotBlank() && password.text.isNotEmpty()
}

@Composable
fun rememberAccountForm(): AccountForm {
    val name = rememberTextFieldState()
    val gomId = rememberTextFieldState()
    val password = rememberTextFieldState()
    return remember { AccountForm(name, gomId, password) }
}

@Composable
fun AccountFields(form: AccountForm, limits: Map<String, Any>) {
    val words = LocalWords.current
    Field(words.account.displayName, form.name, ContentType.PersonFullName, KeyboardType.Text,
        most = limits.number("nameChars").takeIf { it > 0 }, hint = words.account.displayNameNote)
    IdField(form.gomId, hint = words.account.gomIdHint(limits.number("gomIdMin"), limits.number("gomIdMax")))
    PasswordField(words.account.password, form.password, new = true, shown = form.shown, toggle = { form.shown = !form.shown },
        hint = words.common.passwordHint(limits.number("passwordMin")))
}

/**
 * A live invite: who invited (INV-13) and the new account's fields. [joined] is given the group the invite put the person in, or
 * null (INV-11).
 */
@Composable
fun JoinScreen(gom: Gom, token: String, joined: (group: String?) -> Unit, signIn: () -> Unit, read: (String) -> Unit, foot: @Composable () -> Unit) {
    val words = LocalWords.current
    val form = rememberAccountForm()
    var ticks by rememberSaveable { mutableStateOf(false to false) }
    var changed by rememberSaveable { mutableStateOf(0) }
    var dead by remember { mutableStateOf(false) }
    var tries by remember { mutableStateOf(0) }
    val sending = rememberSending()
    val offer = saveOffer()
    val asked = asked(gom.client, changed to tries)
    LinkScreen({ gom.doors.invite(token) }, words.account.deadInvite, words.account.deadInviteNote, dead, signIn, foot) { invite ->
        val facts = asked?.facts
        val terms = facts?.terms
        if (asked == null) {
            Door {}
            return@LinkScreen
        }
        if (facts == null || terms == null) {
            Unanswered({ tries++ }, foot)
            return@LinkScreen
        }
        Door(foot = { LinkWords(words.account.signIn, Modifier.align(Alignment.CenterHorizontally), strong = true, signIn); foot() }) {
            Title(words.account.invited)
            Lead(words.account.about)
            Note("${invite.optString("invitedBy")} ${words.account.invitesYou}")
            ErrorBox(sending.failure?.let { words.say(it, facts.limits) })
            if (changed > 0) ErrorBox(words.terms.changed)
            AccountFields(form, facts.limits)
            AcceptTicks(terms, ticks, { ticks = it }) { read("terms") }
            Button(words.account.createAccount, enabled = !sending.busy) {
                if (!form.filled) return@Button
                if (!(ticks.first && ticks.second)) {
                    sending.failure = Failure("terms_required")
                    return@Button
                }
                sending.send({ gom.doors.join(token, form.account(ticks, terms.version)) }, refused = { failure ->
                    when (failure.code) {
                        "invalid_link" -> dead = true
                        // The terms changed since they were read: ask for the new words, and the ticks again (TRM-5).
                        "update_required" -> {
                            ticks = false to false
                            changed++
                        }
                        else -> return@send false
                    }
                    true
                }) {
                    offer()
                    joined(it.body.opt("group") as? String)
                }
            }
        }
    }
}

/** A reset link: whose password it is, and once saved they are in (ACC-23). */
@Composable
fun ResetScreen(gom: Gom, token: String, saved: () -> Unit, signIn: () -> Unit, foot: @Composable () -> Unit) {
    val words = LocalWords.current
    val password = rememberTextFieldState()
    val code = rememberTextFieldState()
    var shown by rememberSaveable { mutableStateOf(false) }
    var backup by rememberSaveable { mutableStateOf(false) }
    var dead by remember { mutableStateOf(false) }
    val sending = rememberSending()
    val offer = saveOffer()
    val limits = asked(gom.client)?.facts?.limits.orEmpty()
    LinkScreen({ gom.doors.reset(token) }, words.account.deadReset, words.account.deadResetNote, dead, signIn, foot) { link ->
        val twoStep = link.opt("twoStep") == true
        Door(foot = { foot() }) {
            Title(words.account.resetTitle)
            Lead("${words.account.resetFor} @${link.optString("gomId")}. ${words.account.resetNote}")
            ErrorBox(sending.failure?.let { words.say(it, limits) })
            val minimum = limits.number(if (twoStep) "passwordMinTwoStep" else "passwordMin")
            PasswordField(words.settings.newPassword, password, new = true, shown = shown, toggle = { shown = !shown },
                hint = if (minimum > 0) words.common.passwordHint(minimum) else null)
            if (twoStep) CodeField(code, backup, { backup = it })
            Button(words.account.savePassword, enabled = !sending.busy) {
                if (password.text.isEmpty() || (twoStep && code.text.isBlank())) return@Button
                sending.send({ gom.doors.savePassword(token, password.text.toString(), if (twoStep) code.text.toString() else null) }, refused = {
                    code.clearText()
                    if (it.code == "invalid_link") dead = true
                    it.code == "invalid_link"
                }) {
                    offer()
                    saved()
                }
            }
        }
    }
}
