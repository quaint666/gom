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
import io.github.quaint666.gom.core.e2e.KeyDone
import io.github.quaint666.gom.core.e2e.KeyState
import io.github.quaint666.gom.core.e2e.newRecoveryKey
import io.github.quaint666.gom.core.millis
import java.text.DateFormat
import java.util.Date
import java.util.Locale
import kotlinx.coroutines.launch

/**
 * What the part knows: when recovery was set up (null: never), whether this phone holds the keys, whether it has keys to replace a
 * lost device's from (the person's own, or ones set aside, E2E-64), and whether a key saved for a replacement is not in use.
 */
private class Standing(val since: Long?, val here: Boolean, val holds: Boolean, val unused: Boolean)

/**
 * Settings › Encryption (the web's `settings/encryption.tsx`): linking another device, checking a typed recovery key, making a
 * new one and replacing the keys for a lost or stolen device (E2E-9, E2E-17, E2E-64).
 */
@Composable
internal fun EncryptionPart(gom: Gom, me: Me, back: () -> Unit) {
    val words = LocalWords.current
    val flows = remember(gom, me.id) { keyFlows(gom) } ?: return
    val screens = gom.keyScreens
    val scope = rememberCoroutineScope()
    var standing by rememberSeen<Standing>(gom, "encryption")
    var round by remember { mutableIntStateOf(0) }
    var busy by remember { mutableStateOf(false) }
    var failure by remember { mutableStateOf<Failure?>(null) }
    var checked by remember { mutableStateOf<Boolean?>(null) }
    var status by remember { mutableStateOf<String?>(null) }
    /** Without the keys, scanning a computer's code for them. */
    var scanning by remember { mutableStateOf(false) }
    val typed = remember { TextFieldState() }
    val password = remember { TextFieldState() }

    LaunchedEffect(round) {
        // First: it takes in a replacement whose answer never came, which changes what is read next.
        val state = withKeys(null) { flows.state(me.id) }
        val server = withKeys(null) { flows.current() }
        if (server == null) {
            failure = flows.lastFailure
            return@LaunchedEffect
        }
        val holds = withKeys(false) { gom.keys?.identity()?.userId == me.id }
        standing = Standing(server.updatedAt?.let(::millis), state == KeyState.Ready, holds, state == KeyState.Unused)
    }

    fun act(run: suspend () -> Unit) {
        if (busy) return
        busy = true
        failure = null
        status = null
        checked = null
        scope.launch {
            run()
            busy = false
        }
    }

    val changing = screens.changing
    SettingsPage(words.keys.title, back) {
        // It takes a recovery key, or shows one.
        Hidden()
        if (scanning) {
            ScanForKeysContent(flows, me.id, done = {
                scanning = false
                gom.kept.keysPutOff = null
                screens.asked++
                standing = null
                round++
            }, back = { scanning = false })
            return@SettingsPage
        }
        val replacing = screens.replacing
        if (replacing != null) {
            ReplaceContent(gom, me, replacing) { unused ->
                screens.replacing = null
                failure = null
                status = if (unused) words.keys.unused else null
                standing = null
                round++
            }
            return@SettingsPage
        }
        if (changing != null && screens.changePassword.isNotEmpty()) {
            NewKeyContent(changing, words.keyName(me.gomId, screens.changingMade), busy, failure) {
                act {
                    when (val done = withKeys(KeyDone.Failed(Failure("unknown"))) { flows.replaceKey(me.id, changing, screens.changePassword) }) {
                        KeyDone.Done -> {
                            screens.clear()
                            status = words.keys.changed
                            round++
                        }
                        is KeyDone.Failed -> {
                            failure = done.failure
                            // A wrong password keeps the same key for the next try: it may be in the password manager now.
                            if (done.failure.code == "wrong_password" || done.failure.code == "too_many_attempts") screens.changePassword = ""
                        }
                        else -> {
                            screens.clear()
                            status = words.keys.unused
                        }
                    }
                }
            }
            Button(words.common.cancel, secondary = true, enabled = !busy) {
                screens.clear()
                failure = null
            }
            return@SettingsPage
        }
        ErrorBox(failure?.let { words.sayKeys(it) })
        status?.let { Hint(it) }
        val now = standing
        if (now == null) {
            if (failure == null) Hint(words.common.loading) else Button(words.common.retry) { failure = null; round++ }
            return@SettingsPage
        }
        val since = now.since
        if (since == null) {
            Hint(words.keys.notYet)
            return@SettingsPage
        }
        if (now.unused) {
            ErrorBox(words.keys.unused)
            Button(words.keys.understood, secondary = true) {
                act {
                    withKeys(Unit) { flows.discard() }
                    round++
                }
            }
        }
        if (now.here) {
            LinkDeviceCard(flows, me.id)
        } else {
            Note(words.keys.noneOnDevice)
            Button(words.keys.enterNow) {
                gom.kept.keysPutOff = null
                screens.asked++
            }
            SectionTitle(words.link.add)
            Button(words.link.scanComputer, secondary = true) { scanning = true }
        }
        SectionTitle(words.keys.recoveryKey)
        Hint(words.keys.since(DateFormat.getDateInstance(DateFormat.MEDIUM, Locale.forLanguageTag(words.locale)).format(Date(since))))
        fun check() = act {
            checked = withKeys(null) { flows.check(me.id, typed.text.toString()) }
            if (checked == null) failure = flows.lastFailure
        }
        SecretField(words.keys.checkLabel, typed, ::check)
        Button(words.keys.check, secondary = true, enabled = !busy, act = ::check)
        checked?.let { Hint(if (it) words.keys.checkRight else words.keys.checkWrong) }
        if (now.here) {
            SectionTitle(words.keys.changeTitle)
            Hint(words.keys.changeNote)
            fun change() {
                val entered = password.text.toString()
                if (entered.isEmpty()) return
                failure = null
                status = null
                screens.changePassword = entered
                if (screens.changing == null) {
                    screens.changing = newRecoveryKey()
                    screens.changingMade = System.currentTimeMillis()
                }
                password.clearText()
            }
            SecretField(words.keys.password, password, ::change)
            Button(words.keys.makeNew, secondary = true, enabled = !busy, act = ::change)
        }
        if (now.holds) {
            DangerButton(words.keys.lostButton, solid = false, enabled = !busy) {
                status = null
                screens.replacing = Replacing()
            }
        }
    }
}
