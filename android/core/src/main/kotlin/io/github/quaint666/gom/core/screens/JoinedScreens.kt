package io.github.quaint666.gom.core.screens

import androidx.activity.compose.BackHandler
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
import androidx.compose.ui.text.input.KeyboardType
import io.github.quaint666.gom.core.Doors
import io.github.quaint666.gom.core.Failure
import io.github.quaint666.gom.core.Gom
import io.github.quaint666.gom.core.Me
import io.github.quaint666.gom.core.number
import io.github.quaint666.gom.core.say
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** Asking to join, when the owner allows it: the join form and who you are; then the waiting screen. */
@Composable
fun SignUpScreen(gom: Gom, sent: () -> Unit, back: () -> Unit, read: (String) -> Unit, foot: @Composable () -> Unit) {
    val words = LocalWords.current
    val form = rememberAccountForm()
    val note = rememberTextFieldState()
    var ticks by rememberSaveable { mutableStateOf(false to false) }
    var changed by rememberSaveable { mutableStateOf(0) }
    var open by remember { mutableStateOf<Boolean?>(null) }
    var tries by remember { mutableStateOf(0) }
    val sending = rememberSending()
    val asked = asked(gom.client, changed to tries)
    val facts = asked?.facts
    BackHandler { if (!sending.busy) back() }
    LaunchedEffect(Unit) { open = withContext(Dispatchers.IO) { gom.doors.signUpOpen() } }
    val terms = facts?.terms
    if (open == false) {
        Door(centred = true, foot = { foot() }) {
            Title(words.signUp.closed)
            Lead(words.signUp.closedNote, centred = true)
            Button(words.account.signIn, secondary = true, act = back)
        }
    } else if (open == null || asked == null) {
        Door {}
    } else if (facts == null || terms == null) {
        Unanswered({ tries++ }, foot)
    } else {
        Door(foot = { LinkWords(words.account.signIn, Modifier.align(Alignment.CenterHorizontally), strong = true, back); foot() }) {
            Title(words.signUp.title)
            Lead(words.signUp.lead)
            ErrorBox(sending.failure?.let { words.say(it, facts.limits) })
            if (changed > 0) ErrorBox(words.terms.changed)
            AccountFields(form, facts.limits)
            Field(words.signUp.note, note, ContentType("note"), KeyboardType.Text, most = facts.limits.number("noteChars").takeIf { it > 0 },
                hint = words.signUp.noteHint, lines = 2)
            AcceptTicks(terms, ticks, { ticks = it }) { read("terms") }
            Button(words.signUp.send, enabled = !sending.busy) {
                if (!form.filled || note.text.isBlank()) return@Button
                if (!(ticks.first && ticks.second)) {
                    sending.failure = Failure("terms_required")
                    return@Button
                }
                sending.send({ gom.doors.signUp(form.account(ticks, terms.version), note.text.toString()) }, refused = {
                    when (it.code) {
                        "sign_up_closed" -> open = false
                        "update_required" -> {
                            ticks = false to false
                            changed++
                        }
                        else -> return@send false
                    }
                    true
                }) { sent() }
            }
        }
    }
}

/**
 * All someone who asked to join sees until the owner answers (ACC-18): waiting (check again, sign out) or refused (take the request
 * back, sign out). The app also checks each time it comes back to the front.
 */
@Composable
fun WaitingScreen(
    gom: Gom, me: Me, check: suspend () -> Unit, gone: () -> Unit, open: (String) -> Unit,
) {
    val words = LocalWords.current
    val sending = rememberSending()
    var checked by remember { mutableStateOf(false) }
    var asking by rememberSaveable { mutableStateOf(false) }
    var checking by remember { mutableStateOf(0) }
    LaunchedEffect(checking) {
        if (checking == 0) return@LaunchedEffect
        check()
        checked = true
        checking = 0
    }
    Door(centred = true) {
        ErrorBox(sending.failure?.let { words.say(it) })
        if (me.standing == "refused") {
            Title(words.waiting.refused)
            Lead(words.waiting.refusedNote, centred = true)
            if (asking) {
                Lead(words.waiting.withdrawQ, centred = true)
                Button(words.waiting.withdraw, enabled = !sending.busy) { sending.send({ gom.doors.withdraw() }) { gone() } }
                Button(words.common.cancel, secondary = true) { asking = false }
            } else {
                Button(words.waiting.withdraw, secondary = true) { asking = true }
            }
        } else {
            Title(words.waiting.sent)
            Lead(words.waiting.sentNote, centred = true)
            Button(words.waiting.check, enabled = checking == 0) { checking++ }
            if (checked) Hint(words.waiting.stillWaiting, centred = true)
        }
        Button(words.common.signOut, secondary = true, enabled = !sending.busy) {
            sending.send({ gom.account.signOut()?.let { Doors.Answered.Refused(it) } ?: Doors.Answered.Ok(org.json.JSONObject()) }) { gone() }
        }
        LinkWords(words.help.link, Modifier.align(Alignment.CenterHorizontally)) { open("help") }
    }
}

/** Shown once, right after an account is made or a request approved: what Gom is, and the way in (INV-11). */
@Composable
fun WelcomeScreen(gom: Gom, name: String, group: String, help: () -> Unit, picture: () -> Unit, start: () -> Unit) {
    val words = LocalWords.current
    var into by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(group) {
        val groups = withContext(Dispatchers.IO) { gom.doors.groups() }
        // With no group named, the only one they are in.
        into = (if (group.isEmpty()) groups.singleOrNull() else groups.firstOrNull { it.first == group })?.second
    }
    Door {
        Title(if (name.isEmpty()) words.welcome.titleNoName else words.welcome.title(name))
        Lead(words.welcome.lead)
        Note(words.welcome.inviteOnly, words.welcome.inviteOnlyNote)
        Note(words.welcome.ownServer, words.welcome.ownServerNote)
        into?.let { Note(words.welcome.inGroup(it), words.welcome.inGroupNote) }
        Button(into?.let { words.welcome.openGroup(it) } ?: words.welcome.start, act = start)
        Button(words.welcome.picture, secondary = true, act = picture)
        Button(words.help.link, secondary = true, act = help)
    }
}

/**
 * Before anything else for someone who has not accepted the current terms (TRM-2): both ticks, or sign out, or read how to delete
 * the account.
 */
@Composable
fun TermsScreen(gom: Gom, accepted: () -> Unit, gone: () -> Unit, read: (String) -> Unit) {
    val words = LocalWords.current
    var ticks by rememberSaveable { mutableStateOf(false to false) }
    var changed by rememberSaveable { mutableStateOf(0) }
    var tries by remember { mutableStateOf(0) }
    val sending = rememberSending()
    val asked = asked(gom.client, changed to tries)
    val terms = asked?.facts?.terms
    Door(centred = true) {
        if (asked != null && terms == null) {
            ErrorBox(words.errors.network)
            Button(words.common.retry) { tries++ }
        }
        if (terms != null) {
            val said = terms.words[LocalLanguage.current].orEmpty()
            Title(said["gateTitle"].orEmpty())
            Lead(said["gateLead"].orEmpty())
            ErrorBox(sending.failure?.let { words.say(it) })
            if (changed > 0) ErrorBox(words.terms.changed)
            AcceptTicks(terms, ticks, { ticks = it }) { read("terms") }
            Button(said["accept"].orEmpty(), enabled = !sending.busy && ticks.first && ticks.second) {
                sending.send({ gom.doors.acceptTerms(terms.version) }, refused = {
                    if (it.code == "update_required") {
                        ticks = false to false
                        changed++
                    }
                    it.code == "update_required"
                }) { accepted() }
            }
            LinkWords(said["deleteInstead"].orEmpty()) { read("delete-account") }
        }
        Button(words.common.signOut, secondary = true, enabled = !sending.busy) {
            sending.send({ gom.account.signOut()?.let { Doors.Answered.Refused(it) } ?: Doors.Answered.Ok(org.json.JSONObject()) }) { gone() }
        }
    }
}

/** Someone's add-me link. Nothing is sent until the button is pressed: a link never changes anything. */
@Composable
fun AddScreen(gom: Gom, gomId: String, leave: () -> Unit) {
    val words = LocalWords.current
    var done by rememberSaveable { mutableStateOf<String?>(null) }
    val sending = rememberSending()
    BackHandler { leave() }
    Door(centred = true) {
        Title(words.account.befriendTitle(gomId))
        ErrorBox(sending.failure?.let { words.say(it) })
        val said = done
        if (said == null) {
            Button(words.account.sendFriendRequest, enabled = !sending.busy) {
                sending.send({ gom.doors.askFriend(gomId) }) {
                    done = if (it.body.opt("status") == "friends") words.friends.alreadyFriends(gomId) else words.friends.requestSentTo(gomId)
                }
            }
        } else {
            Lead(said, centred = true)
        }
        Button(words.account.toHome, secondary = true, act = leave)
    }
}
