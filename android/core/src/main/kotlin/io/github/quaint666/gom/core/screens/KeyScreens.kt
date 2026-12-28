package io.github.quaint666.gom.core.screens

import androidx.activity.compose.LocalActivity
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import io.github.quaint666.gom.core.Failure
import io.github.quaint666.gom.core.Gom
import io.github.quaint666.gom.core.e2e.DeviceKeys
import io.github.quaint666.gom.core.e2e.KeyFlows
import io.github.quaint666.gom.core.e2e.NewKey
import io.github.quaint666.gom.core.e2e.PhoneDeviceCrypto
import io.github.quaint666.gom.core.e2e.PhoneLinkCrypto
import io.github.quaint666.gom.core.say
import io.github.quaint666.gom.shared.Words
import java.io.IOException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * What the recovery-key screens hold while the app runs: it outlives a screen turning and leaving for the password manager, and
 * is gone, never sent, when Android ends the app (E2E-114).
 */
class KeyScreens {
    /** A new key shown and not yet taken by the server, and for starting over the password and the keys it replaces. */
    var new by mutableStateOf<NewKey?>(null)
    var password by mutableStateOf<String?>(null)
    var replaces: String? = null
    /** A new recovery key for the same keys, shown in Settings and not yet taken. */
    var changing by mutableStateOf<String?>(null)
    var changingMade = 0L
    var changePassword: String = ""
    /** Replacing the keys for a lost or stolen device, from the button in Settings until it is left. */
    internal var replacing by mutableStateOf<Replacing?>(null)
    /** Goes up when the question about the keys is to be asked again. */
    var asked by mutableIntStateOf(0)

    fun clear() {
        new = null
        password = null
        replaces = null
        changing = null
        changePassword = ""
        replacing = null
    }
}

/** Null on a phone that keeps no keys. */
internal fun keyFlows(gom: Gom): KeyFlows? = gom.keys?.let { keys ->
    val send = { method: String, path: String, json: String? ->
        if (method != "GET") gom.keyAnswer.drop()
        if (method == "GET" && path.startsWith("/api/keys?device=")) gom.keyAnswer.offer(path) { gom.http.send(method, path, json) }
        else gom.http.send(method, path, json)
    }
    KeyFlows(DeviceKeys(keys, PhoneDeviceCrypto, send), PhoneDeviceCrypto, PhoneLinkCrypto, send)
}

/** Runs [run] off the main thread; [failed] when the keys cannot be read or written on this phone. */
internal suspend fun <T> withKeys(failed: T, run: () -> T): T = withContext(Dispatchers.IO) {
    try {
        run()
    } catch (_: IOException) {
        failed
    }
}

/** What the pages say for the codes the key screens can get (`Scripts/text.ts`), on top of [say]'s. */
internal fun Words.sayKeys(failure: Failure): String = when (failure.code) {
    "wrong_password" -> errors.wrongPassword
    "keys_changed" -> errors.keysChanged
    "link_gone" -> errors.linkGone
    "no_keys" -> keys.noneOnDevice
    else -> say(failure)
}

/** A field for a secret, whose text is never put in the saved state of the screen. */
@Composable
internal fun SecretField(label: String, state: TextFieldState, onDone: () -> Unit) {
    var shown by remember { mutableStateOf(false) }
    PasswordField(label, state, new = false, shown, { shown = !shown }, onDone = onDone)
}

/**
 * A new recovery key, shown once and then proved saved by typing its last four characters (E2E-3): before the chats and in
 * Settings. The password manager saves it as [name]. [saved] may be asked again after a [failure].
 */
@Composable
internal fun NewKeyContent(recoveryKey: String, name: String, busy: Boolean, failure: Failure?, saved: () -> Unit) {
    val words = LocalWords.current
    val look = LocalLook.current
    val context = LocalContext.current
    var proving by rememberSaveable(recoveryKey) { mutableStateOf(false) }
    val last = remember(recoveryKey) { TextFieldState() }
    var wrong by remember { mutableStateOf(false) }
    var copied by remember { mutableStateOf(false) }
    val passwords = LocalPasswords.current
    val activity = LocalActivity.current
    val scope = rememberCoroutineScope()
    var saving by remember { mutableStateOf(false) }
    var kept by remember(recoveryKey) { mutableStateOf<Saved?>(null) }
    Hidden()
    if (proving) {
        fun prove() {
            wrong = !last.text.toString().trim().equals(recoveryKey.takeLast(4), ignoreCase = true)
            if (!wrong && !busy) saved()
        }
        Title(words.keys.proveTitle)
        Lead(words.keys.proveNote)
        if (wrong) ErrorBox(words.keys.proveWrong)
        ErrorBox(failure?.let { words.sayKeys(it) })
        Field(words.keys.lastFour, last, ContentType("off"), KeyboardType.Ascii, onDone = ::prove, most = 4)
        Button(words.keys.done, enabled = !busy, act = ::prove)
        Button(words.keys.seeAgain, secondary = true, enabled = !busy) { proving = false; wrong = false }
    } else {
        Title(words.keys.saveTitle)
        Lead(words.keys.saveNote)
        Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(look.colour(look.pair.surface)).padding(14.dp)) {
            BasicText(
                recoveryKey.split('-').chunked(4).joinToString("\n") { it.joinToString(" ") },
                Modifier.fillMaxWidth().testTag("recovery-key"),
                style = style(look.pair.text, 18, align = TextAlign.Center).copy(fontFamily = FontFamily.Monospace),
            )
        }
        Button(words.keys.copy, secondary = true) { copySecret(context, recoveryKey); copied = true }
        if (copied) Hint(words.keys.copied)
        Button(words.keys.manager, secondary = true, enabled = !saving) {
            // One sheet at a time (UX-2).
            if (!saving && activity != null) {
                saving = true
                kept = null
                scope.launch {
                    kept = passwords.save(activity, name, recoveryKey)
                    saving = false
                }
            }
        }
        when (kept) {
            Saved.Yes -> Hint(words.app.keySaved)
            Saved.No -> Hint(words.app.keyNotSaved)
            Saved.NoManager -> Hint(words.app.keyNoManager)
            null -> {}
        }
        if (kept == Saved.No || kept == Saved.NoManager) Hint(words.app.keyByHand)
        Hint(words.keys.neverAsks)
        Button(words.keys.saved) { proving = true }
    }
}
