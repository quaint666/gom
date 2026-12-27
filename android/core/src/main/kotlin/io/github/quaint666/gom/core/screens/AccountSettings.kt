package io.github.quaint666.gom.core.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.input.clearText
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import io.github.quaint666.gom.core.Gom
import io.github.quaint666.gom.core.Me
import io.github.quaint666.gom.core.number
import io.github.quaint666.gom.core.settings.Profile
import io.github.quaint666.gom.core.settings.Session
import io.github.quaint666.gom.core.text
import io.github.quaint666.gom.shared.Colours
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.DateTimeParseException
import java.time.format.FormatStyle
import java.util.Locale
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * The password, the devices signed in, two-step sign-in and deleting the account (SET-8). A backup code made here is kept as the
 * sign-in's is, until it is said to be saved (ACC-40).
 */
@Composable
internal fun AccountPart(gom: Gom, me: Me, data: SettingsData, notMe: Boolean, back: () -> Unit, signedOut: () -> Unit,
    replaceKeys: () -> Unit) {
    val words = LocalWords.current
    val scope = rememberCoroutineScope()
    var backup by remember { mutableStateOf<String?>(null) }

    fun made(code: String?) {
        if (code == null) return
        scope.launch {
            withContext(Dispatchers.IO) { gom.account.keepBackupCode(me.id, code) }
            backup = code
        }
    }

    val code = backup
    if (code != null) {
        BackupCodeScreen(code) {
            gom.account.backupCodeSaved()
            backup = null
        }
        return
    }
    // One password shown, all shown.
    var shown by rememberSaveable { mutableStateOf(false) }
    val toggle = { shown = !shown }
    SettingsPage(words.settings.account, back) {
        val profile = data.profile
        if (profile == null) {
            Hint(words.common.loading)
        } else {
            if (notMe) Note(words.accountNotices.ended)
            if (profile.signInClosed) SignInClosed(data, shown, toggle)
            Password(data, profile, shown, toggle, ::made)
            Devices(data, shown, toggle, replaceKeys.takeIf { gom.keys != null && data.limits["encryption"] == true })
            TwoStep(data, profile, shown, toggle, ::made)
            if (!profile.owner) Delete(gom, data, profile, shown, toggle, signedOut)
        }
    }
}

/** A dangerous act in the one shape (UX-10): the act's own button is solid red, a control that only leads to it outlined red. */
@Composable
internal fun DangerButton(label: String, solid: Boolean, enabled: Boolean = true, act: () -> Unit) {
    val look = LocalLook.current
    val shape = RoundedCornerShape(8.dp)
    Box(
        Modifier.fillMaxWidth().heightIn(min = 48.dp).alpha(if (enabled) 1f else 0.6f).clip(shape)
            .background(look.colour(if (solid) Colours.danger else look.pair.surface)).border(1.dp, look.colour(Colours.danger), shape)
            .clickable(enabled = enabled, role = Role.Button, onClick = act).padding(horizontal = 16.dp, vertical = 8.dp),
        contentAlignment = Alignment.Center,
    ) { BasicText(label, style = style(if (solid) Colours.onDanger else Colours.errText, 16, FontWeight.SemiBold, TextAlign.Center)) }
}

/** A card of one act: its refusal at the top, then [content]. */
@Composable
private fun Card(content: @Composable () -> Unit) {
    val look = LocalLook.current
    Column(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(look.colour(look.pair.surface)).padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) { content() }
}

@Composable
private fun SignInClosed(data: SettingsData, shown: Boolean, toggle: () -> Unit) {
    val words = LocalWords.current
    val sending = rememberSending()
    val password = rememberTextFieldState()
    SectionTitle(words.settings.signInClosedTitle)
    Card {
        Hint(words.settings.signInClosedNote(data.limits.number("signInTries")))
        ErrorBox(sending.failure?.let { words.saySettings(it, data.limits) })
        PasswordField(words.account.password, password, new = false, shown = shown, toggle = toggle)
        Button(words.settings.signInReopen, secondary = true, enabled = !sending.busy) {
            if (password.text.isNotEmpty()) sending.send({ data.api.reopenSignIn(password.text.toString()) }, stay = true) {
                data.profile = data.profile?.copy(signInClosed = false)
            }
        }
    }
}

@Composable
private fun Password(data: SettingsData, profile: Profile, shown: Boolean, toggle: () -> Unit, made: (String?) -> Unit) {
    val words = LocalWords.current
    val sending = rememberSending()
    val scope = rememberCoroutineScope()
    val current = rememberTextFieldState()
    val next = rememberTextFieldState()
    val code = rememberTextFieldState()
    var backup by rememberSaveable { mutableStateOf(false) }
    var changed by rememberSaveable { mutableStateOf(false) }
    val least = data.limits.number(if (profile.twoStep) "passwordMinTwoStep" else "passwordMin")

    fun save() {
        if (current.text.isEmpty() || next.text.isEmpty() || (profile.twoStep && code.text.isBlank())) return
        changed = false
        sending.send({
            data.api.changePassword(current.text.toString(), next.text.toString(), if (profile.twoStep) code.text.toString() else null)
        }, stay = true, refused = { code.clearText(); false }) { answer ->
            current.clearText()
            next.clearText()
            code.clearText()
            changed = true
            made(answer.body.text("backupCode"))
            scope.launch { data.loadSessions() }
        }
    }

    SectionTitle(words.settings.password)
    Card {
        ErrorBox(sending.failure?.let { words.saySettings(it, data.limits) })
        PasswordField(words.settings.currentPassword, current, new = false, shown = shown, toggle = toggle)
        PasswordField(words.settings.newPassword, next, new = true, shown = shown, toggle = toggle,
            hint = "${words.common.passwordHint(least)} ${words.settings.othersSignedOut}")
        if (profile.twoStep) CodeField(code, backup, { backup = it })
        Button(words.settings.changePassword, enabled = !sending.busy, act = ::save)
        if (changed) Hint(words.settings.passwordChanged)
    }
}

/** A time the server wrote, as this phone writes dates, in [language]. */
internal fun dated(time: String, language: String, zone: ZoneId = ZoneId.systemDefault()): String = try {
    DateTimeFormatter.ofLocalizedDateTime(FormatStyle.MEDIUM, FormatStyle.SHORT).withLocale(Locale.forLanguageTag(language))
        .format(OffsetDateTime.parse(time).atZoneSameInstant(zone))
} catch (_: DateTimeParseException) {
    ""
}

/** The devices signed in, each other one ended with the password, and all others at once (ACC-8, ACC-30). */
@Composable
private fun Devices(data: SettingsData, shown: Boolean, toggle: () -> Unit, replaceKeys: (() -> Unit)?) {
    val words = LocalWords.current
    var open by rememberSaveable { mutableStateOf<String?>(null) }
    SectionTitle(words.settings.devices)
    val sessions = data.sessions
    if (sessions == null) {
        Hint(words.common.loading)
        return
    }
    val look = LocalLook.current
    val card = RoundedCornerShape(16.dp)
    Column(Modifier.fillMaxWidth().clip(card).background(look.colour(look.pair.surface)).border(1.dp, look.colour(look.pair.border), card)) {
        sessions.forEachIndexed { at, session ->
            if (at > 0) Box(Modifier.fillMaxWidth().height(1.dp).background(look.colour(look.pair.border)))
            Device(data, session, open == session.id, { open = if (it) session.id else null }, shown, toggle)
        }
    }
    Others(data, sessions.any { !it.current }, shown, toggle, replaceKeys)
}

@Composable
private fun Device(data: SettingsData, session: Session, open: Boolean, set: (Boolean) -> Unit, shown: Boolean, toggle: () -> Unit) {
    val words = LocalWords.current
    val look = LocalLook.current
    val language = LocalLanguage.current
    val sending = rememberSending()
    val scope = rememberCoroutineScope()
    Column(Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 10.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    BasicText(session.device, style = style(look.pair.text, 16, FontWeight.SemiBold))
                    if (session.current) BasicText(words.settings.thisDevice, Modifier.border(1.dp, look.colour(look.pair.border), CircleShape)
                        .padding(horizontal = 8.dp, vertical = 2.dp), style = style(look.pair.muted, 12, FontWeight.SemiBold))
                }
                Hint(words.settings.signedInAt(dated(session.signedInAt, language)))
                Hint(words.settings.lastSeen(dated(session.seenAt, language)))
            }
            if (!session.current && !open) {
                val shape = RoundedCornerShape(8.dp)
                Box(Modifier.heightIn(min = 44.dp).clip(shape).border(1.dp, look.colour(look.pair.border), shape)
                    .clickable(role = Role.Button) { set(true) }.padding(horizontal = 12.dp), contentAlignment = Alignment.Center) {
                    BasicText(words.settings.signOutDevice, style = style(look.pair.text, 14, FontWeight.SemiBold))
                }
            }
        }
        if (!session.current && open) {
            val password = rememberTextFieldState()
            ErrorBox(sending.failure?.let { words.saySettings(it, data.limits) })
            PasswordField(words.account.password, password, new = false, shown = shown, toggle = toggle)
            DangerButton(words.settings.signOutDevice, solid = true, enabled = !sending.busy) {
                if (password.text.isNotEmpty()) sending.send({ data.api.endSession(session.id, password.text.toString()) }, stay = true) {
                    set(false)
                    scope.launch { data.loadSessions() }
                }
            }
            Button(words.common.cancel, secondary = true) { set(false) }
        }
    }
}

@Composable
private fun Others(data: SettingsData, any: Boolean, shown: Boolean, toggle: () -> Unit, replaceKeys: (() -> Unit)?) {
    val words = LocalWords.current
    val sending = rememberSending()
    val scope = rememberCoroutineScope()
    var open by rememberSaveable { mutableStateOf(false) }
    var ended by rememberSaveable { mutableStateOf<Int?>(null) }
    val count = ended
    if (count != null) {
        // What is still worth doing: the password form is above (ACC-30).
        Note("${words.settings.othersEnded(count)} ${words.settings.othersEndedNote}")
        if (replaceKeys != null) {
            Hint(words.settings.lostDevice)
            Button(words.keys.lostButton, secondary = true, act = replaceKeys)
        }
        return
    }
    if (!any) return
    if (!open) {
        Button(words.settings.signOutOthers, secondary = true) { open = true }
        return
    }
    val password = rememberTextFieldState()
    Card {
        ErrorBox(sending.failure?.let { words.saySettings(it, data.limits) })
        PasswordField(words.account.password, password, new = false, shown = shown, toggle = toggle)
        DangerButton(words.settings.signOutOthers, solid = true, enabled = !sending.busy) {
            if (password.text.isNotEmpty()) sending.send({ data.api.endOthers(password.text.toString()) }, stay = true) { answer ->
                open = false
                ended = answer.body.optInt("ended")
                scope.launch { data.loadSessions() }
            }
        }
        Button(words.common.cancel, secondary = true) { open = false }
    }
}

/** For good: opened first, then what it does, then the Gom ID and the password before the button works (ACC-13, UX-10). */
@Composable
private fun Delete(gom: Gom, data: SettingsData, profile: Profile, shown: Boolean, toggle: () -> Unit, signedOut: () -> Unit) {
    val words = LocalWords.current
    val sending = rememberSending()
    val scope = rememberCoroutineScope()
    var open by rememberSaveable { mutableStateOf(false) }
    val confirm = rememberTextFieldState()
    val password = rememberTextFieldState()
    SectionTitle(words.settings.dangerZone)
    if (!open) {
        DangerButton(words.settings.deleteOpen, solid = false) { open = true }
        return
    }
    val typed = confirm.text.toString().trim().removePrefix("@").lowercase(Locale.ROOT)
    Card {
        BasicText(words.settings.deleteAccount, style = style(LocalLook.current.pair.text, 16, FontWeight.SemiBold))
        Hint(words.settings.deleteNote)
        ErrorBox(sending.failure?.let { words.saySettings(it, data.limits) })
        IdField(confirm, hint = words.settings.deleteConfirm(profile.gomId))
        PasswordField(words.account.password, password, new = false, shown = shown, toggle = toggle)
        DangerButton(words.settings.deleteForever, solid = true, enabled = !sending.busy && typed == profile.gomId && password.text.isNotEmpty()) {
            sending.send({ data.api.deleteAccount(confirm.text.toString().trim(), password.text.toString()) }) {
                scope.launch {
                    withContext(Dispatchers.IO) { gom.account.deleted() }
                    signedOut()
                }
            }
        }
        Button(words.common.cancel, secondary = true) {
            open = false
            confirm.clearText()
            password.clearText()
        }
    }
}
