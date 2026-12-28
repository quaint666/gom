package io.github.quaint666.gom.core.screens

import android.content.ClipData
import android.graphics.BitmapFactory
import android.os.PersistableBundle
import android.util.Base64
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.input.clearText
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.ClipEntry
import androidx.compose.ui.platform.LocalClipboard
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import androidx.core.net.toUri
import io.github.quaint666.gom.core.Doors
import io.github.quaint666.gom.core.settings.Profile
import io.github.quaint666.gom.core.settings.TwoStepKey
import io.github.quaint666.gom.core.text
import kotlinx.coroutines.launch

/** A key being set up is kept in the screen's saved state, so that it is still there on coming back (ACC-42). */
private val KeySaver = listSaver<TwoStepKey?, String>(
    save = { key -> if (key == null) emptyList() else listOf(key.key, key.uri, key.qr) },
    restore = { saved -> saved.takeIf { it.size == 3 }?.let { TwoStepKey(it[0], it[1], it[2]) } },
)

/** Two-step sign-in: what it is and a button to start; the key to add; or, when on, a new backup code and the way off (ACC-11). */
@Composable
internal fun TwoStep(data: SettingsData, profile: Profile, shown: Boolean, toggle: () -> Unit, made: (String?) -> Unit) {
    val words = LocalWords.current
    val sending = rememberSending()
    val scope = rememberCoroutineScope()
    var key by rememberSaveable(stateSaver = KeySaver) { mutableStateOf<TwoStepKey?>(null) }
    val code = rememberTextFieldState()
    val password = rememberTextFieldState()
    var backup by rememberSaveable { mutableStateOf(false) }
    var said by rememberSaveable { mutableStateOf<Boolean?>(null) }

    fun filled() = code.text.isNotBlank() && password.text.isNotEmpty()
    /** The code is used up by a try, the password by a success. */
    fun act(request: () -> Doors.Answered, done: (Doors.Answered.Ok) -> Unit) {
        if (!filled()) return
        said = null
        sending.send(request, stay = true, refused = { code.clearText(); false }) { answer ->
            code.clearText()
            password.clearText()
            done(answer)
        }
    }

    @Composable
    fun fields(anyCode: Boolean) {
        CodeField(code, anyCode && backup, { backup = it })
        PasswordField(words.account.password, password, new = false, shown = shown, toggle = toggle)
    }

    SectionTitle(words.settings.twoStep)
    Card {
        ErrorBox(sending.failure?.let { words.saySettings(it, data.limits) })
        val setting = key
        when {
            profile.twoStep -> {
                Hint("${words.settings.twoStepOnNote} ${words.settings.othersSignedOut}")
                fields(anyCode = true)
                Button(words.settings.newBackup, secondary = true, enabled = !sending.busy) {
                    act({ data.api.newBackupCode(code.text.toString(), password.text.toString()) }) { made(it.body.text("backupCode")) }
                }
                DangerButton(words.settings.twoStepTurnOff, solid = false, enabled = !sending.busy) {
                    act({ data.api.twoStepOff(code.text.toString(), password.text.toString()) }) {
                        data.profile = data.profile?.copy(twoStep = false)
                        said = false
                        scope.launch { data.loadSessions() }
                    }
                }
            }
            setting == null -> {
                Hint(words.settings.twoStepOffNote)
                Button(words.settings.twoStepStart, secondary = true, enabled = !sending.busy) {
                    said = null
                    sending.send({ data.api.newTwoStepKey() }, stay = true) { answer ->
                        val secret = answer.body.text("key")
                        val uri = answer.body.text("uri")
                        if (secret != null && uri != null) key = TwoStepKey(secret, uri, answer.body.text("qr").orEmpty())
                    }
                }
            }
            else -> {
                SetUp(setting)
                Hint("${words.settings.twoStepConfirm} ${words.settings.othersSignedOut}")
                fields(anyCode = false)
                Button(words.settings.twoStepTurnOn, enabled = !sending.busy) {
                    act({ data.api.twoStepOn(setting.key, code.text.toString(), password.text.toString()) }) {
                        key = null
                        data.profile = data.profile?.copy(twoStep = true)
                        said = true
                        made(it.body.text("backupCode"))
                        scope.launch { data.loadSessions() }
                    }
                }
                Button(words.common.cancel, secondary = true) {
                    key = null
                    sending.failure = null
                    code.clearText()
                    password.clearText()
                }
            }
        }
        said?.let { Hint(if (it) words.settings.twoStepNowOn else words.settings.twoStepNowOff) }
    }
}

/** The three ways to give the key to an authenticator app: open it on this phone, copy the key, or scan it from another (ACC-42). */
@Composable
private fun SetUp(key: TwoStepKey) {
    val words = LocalWords.current
    val look = LocalLook.current
    val browse = LocalBrowse.current
    val clipboard = LocalClipboard.current
    val scope = rememberCoroutineScope()
    var copied by remember { mutableStateOf(false) }
    Hint(words.settings.twoStepOnPhone)
    Button(words.settings.twoStepOpenApp) { browse(key.uri.toUri()) }
    Hint(words.settings.twoStepKey)
    val grouped = key.key.chunked(4).joinToString(" ")
    BasicText(grouped, style = style(look.pair.text, 18).copy(fontFamily = FontFamily.Monospace))
    Button(words.keys.copy, secondary = true) {
        scope.launch {
            val clip = ClipData.newPlainText(null, key.key)
            // Android then does not show it in the clipboard's preview.
            clip.description.extras = PersistableBundle().apply { putBoolean("android.content.extra.IS_SENSITIVE", true) }
            clipboard.setClipEntry(ClipEntry(clip))
            copied = true
        }
    }
    if (copied) Hint(words.friends.copied)
    Hint(words.settings.twoStepOtherPhone)
    val picture = remember(key.qr) {
        val bytes = runCatching { Base64.decode(key.qr.substringAfter("base64,"), Base64.DEFAULT) }.getOrNull()
        bytes?.let { BitmapFactory.decodeByteArray(it, 0, it.size) }
    }
    picture?.let {
        // Black on white in every look, as a camera reads it.
        Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
            Image(it.asImageBitmap(), words.settings.twoStepQr, Modifier.background(Color.White).padding(8.dp).size(200.dp))
        }
    }
}
