package io.github.quaint666.gom.core.screens

import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.clearText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import io.github.quaint666.gom.core.Failure
import io.github.quaint666.gom.core.Gom
import io.github.quaint666.gom.core.Me
import io.github.quaint666.gom.core.e2e.Begun
import io.github.quaint666.gom.core.e2e.KeyReplacement
import io.github.quaint666.gom.core.e2e.PhoneCrypto
import io.github.quaint666.gom.core.e2e.Replaced
import io.github.quaint666.gom.core.e2e.Replacement
import io.github.quaint666.gom.core.number
import io.github.quaint666.gom.core.settings.SettingsApi
import io.github.quaint666.gom.shared.Lists
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** Refusals that leave the key on screen: no answer came, so the same is sent again. */
private val UNANSWERED = setOf("network", "server", "unknown")

/** A replacement under way: in memory only, so it outlives a screen turning and leaving for the password manager (E2E-114). */
internal class Replacing {
    var replacement: Replacement? = null
    var password = ""
    var newPassword = ""
    var code: String? = null
    var saved = false
    var showing by mutableStateOf(false)
    var done by mutableStateOf(false)
    /** With a backup code used, the next one, until it is said to be saved (ACC-40). */
    var backup by mutableStateOf<String?>(null)
}

/** Null on a phone that keeps no keys. */
private fun replacements(gom: Gom, userId: String): KeyReplacement? = gom.keys?.let { keys ->
    KeyReplacement(keys, PhoneCrypto, { method, path, json -> gom.http.send(method, path, json) },
        { chat -> gom.e2e?.catchUp(userId, chat) })
}

/**
 * Settings › Encryption › a lost or stolen device (E2E-64, E2E-65; the web's `replacekeys.tsx`): the passwords, then the new
 * recovery key, saved and checked, and only then anything sent. [close] leaves it, saying whether the key just saved is not in use.
 */
@Composable
internal fun ReplaceContent(gom: Gom, me: Me, state: Replacing, close: (unused: Boolean) -> Unit) {
    val words = LocalWords.current
    val replacing = remember(gom, me.id) { replacements(gom, me.id) } ?: return
    val scope = rememberCoroutineScope()
    var busy by remember { mutableStateOf(false) }
    var failure by remember { mutableStateOf<Failure?>(null) }
    var twoStep by remember { mutableStateOf<Boolean?>(null) }
    var limits by remember { mutableStateOf<Map<String, Any>>(emptyMap()) }
    var round by remember { mutableIntStateOf(0) }
    val password = remember { TextFieldState() }
    val next = remember { TextFieldState() }
    val code = remember { TextFieldState() }
    var backupCode by remember { mutableStateOf(false) }
    var shown by remember { mutableStateOf(false) }

    LaunchedEffect(round) {
        limits = withContext(Dispatchers.IO) { (gom.client.kept() ?: gom.client.read())?.limits }.orEmpty()
        twoStep = withContext(Dispatchers.IO) { SettingsApi(gom.http).profile() }?.twoStep
        if (twoStep == null) failure = Failure("network")
    }

    fun act(run: suspend () -> Unit) {
        if (busy) return
        busy = true
        failure = null
        scope.launch {
            run()
            busy = false
        }
    }

    suspend fun send(replacement: Replacement) {
        val sent = withKeys(Replaced.Failed(Failure("unknown"))) {
            replacing.finish(me.id, replacement, state.password, state.newPassword, state.code)
        }
        when (sent) {
            is Replaced.Done -> {
                // What was opened under the old keys' session is opened again under the new ones.
                gom.e2e?.forget()
                sent.backupCode?.let {
                    withContext(Dispatchers.IO) { gom.account.keepBackupCode(me.id, it) }
                    state.backup = it
                }
                state.done = true
            }
            Replaced.Unused -> close(true)
            is Replaced.Failed -> {
                failure = sent.failure
                if (sent.failure.code in UNANSWERED) return
                state.showing = false
                state.code = null
                if (sent.failure.code == "wrong_password") state.password = ""
            }
        }
    }

    val shownBackup = state.backup
    if (state.done) {
        if (shownBackup != null) {
            BackupCodeScreen(shownBackup) {
                gom.account.backupCodeSaved()
                state.backup = null
            }
            return
        }
        Note(words.keys.replaced)
        Button(words.common.back) { close(false) }
        return
    }
    val held = state.replacement
    if (state.showing && held != null) {
        NewKeyContent(held.new.recoveryKey, words.keyName(me.gomId, held.new.made), busy, failure) {
            state.saved = true
            act { send(held) }
        }
        Button(words.common.cancel, secondary = true, enabled = !busy) { close(false) }
        return
    }
    Hidden()
    SectionTitle(words.keys.lostTitle)
    Hint(words.keys.lostNote)
    Hint(words.keys.lostManager)
    ErrorBox(failure?.let { if (it.code == "keys_behind") words.errors.keysBehind else words.saySettings(it, limits) })
    val two = twoStep
    if (two == null) {
        if (failure == null) Hint(words.common.loading) else Button(words.common.retry) { failure = null; round++ }
        Button(words.common.cancel, secondary = true) { close(false) }
        return
    }
    fun ask() {
        val old = password.text.toString()
        val new = next.text.toString()
        val entered = code.text.toString().trim()
        if (old.isEmpty() || new.isEmpty() || (two && entered.isEmpty())) return
        act {
            // A password manager may fill the recovery key in here: said before a new key is shown, not after it is saved (E2E-18).
            val written = Regex(Lists.RECOVERY_KEY_AS_WRITTEN)
            if (written.matches(old.trim()) || written.matches(new.trim())) {
                failure = Failure("recovery_key")
                return@act
            }
            state.password = old
            state.newPassword = new
            state.code = entered.takeIf { two }
            val replacement = state.replacement ?: when (val begun = withKeys(Begun.Failed(Failure("unknown"))) { replacing.begin(me.id) }) {
                is Begun.Ready -> begun.replacement.also { state.replacement = it }
                is Begun.Failed -> {
                    failure = begun.failure
                    return@act
                }
            }
            password.clearText()
            next.clearText()
            code.clearText()
            if (state.saved) send(replacement) else state.showing = true
        }
    }
    val toggle = { shown = !shown }
    PasswordField(words.keys.password, password, new = false, shown = shown, toggle = toggle)
    PasswordField(words.keys.newPassword, next, new = true, shown = shown, toggle = toggle, onDone = ::ask,
        hint = words.common.passwordHint(limits.number(if (two) "passwordMinTwoStep" else "passwordMin")))
    if (two) CodeField(code, backupCode, { backupCode = it })
    DangerButton(words.keys.replace, solid = true, enabled = !busy, act = ::ask)
    Button(words.common.cancel, secondary = true, enabled = !busy) { close(false) }
}
