package io.github.quaint666.gom.core.screens

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.text.input.clearText
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.text.input.KeyboardType
import io.github.quaint666.gom.core.Account
import io.github.quaint666.gom.core.Failure
import io.github.quaint666.gom.core.say
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * Sign-in and its second step. What was typed, the step and a use of the backup code survive the phone turning and Android ending
 * the app in the background: they are the screen's saved state, which is held in memory and never written to disk (ACC-37).
 * [foot] stands under both steps, the language choice; [ways] under the first alone, the other ways in and the public pages.
 */
@Composable
fun SignInScreen(signIn: (gomId: String, password: String, code: String?) -> Account.SignIn, done: () -> Unit, foot: @Composable () -> Unit, ways: @Composable () -> Unit) {
    val words = LocalWords.current
    val gomId = rememberTextFieldState()
    val password = rememberTextFieldState()
    var shown by rememberSaveable { mutableStateOf(false) }
    var forgot by rememberSaveable { mutableStateOf(false) }
    var asking by rememberSaveable { mutableStateOf(false) }
    val code = rememberTextFieldState()
    var backup by rememberSaveable { mutableStateOf(false) }
    // Not saved: after Android ends the app there is no request under way, and the button is usable.
    var busy by remember { mutableStateOf(false) }
    var failure by remember { mutableStateOf<Failure?>(null) }
    var refusals by remember { mutableStateOf(0) }
    val scope = rememberCoroutineScope()
    val codeFocus = remember { FocusRequester() }

    fun submit() {
        // A second tap while the first is under way does nothing (UX-2); neither does a form with a field left empty.
        if (busy || gomId.text.isBlank() || password.text.isEmpty() || (asking && code.text.isBlank())) return
        busy = true
        failure = null
        scope.launch {
            when (val result = withContext(Dispatchers.IO) { signIn(gomId.text.toString(), password.text.toString(), if (asking) code.text.toString() else null) }) {
                // The button stays off until the screen has gone (UX-1).
                Account.SignIn.Done -> done()
                Account.SignIn.CodeWanted -> { asking = true; busy = false }
                is Account.SignIn.Refused -> {
                    if (asking) code.clearText()
                    failure = result.failure
                    refusals++
                    busy = false
                }
            }
        }
    }

    /** Back from the code step forgets the password and the code (ACC-11). */
    fun back() {
        asking = false
        code.clearText()
        password.clearText()
        backup = false
        failure = null
    }

    if (asking) {
        BackHandler { if (!busy) back() }
        // The code step is drawn, or its code is refused: the code field takes the focus.
        LaunchedEffect(refusals, backup) { codeFocus.requestFocus() }
        Door(foot = { Hint(words.account.twoStepLost, centred = true); foot() }) {
            Title(words.account.twoStepTitle)
            ErrorBox(failure?.let { words.say(it) })
            Lead(words.account.twoStepAsk)
            val swap = @Composable {
                LinkWords(if (backup) words.account.usePhoneCode else words.account.useBackup, strong = true) {
                    backup = !backup
                    code.clearText()
                }
            }
            if (backup) {
                Field(words.account.backupCode, code, ContentType.Password, KeyboardType.Ascii, onDone = ::submit, focus = codeFocus, most = 40, aside = swap)
            } else {
                Field(words.account.code, code, ContentType.SmsOtpCode, KeyboardType.Number, onDone = ::submit, focus = codeFocus, most = 7, aside = swap)
            }
            Button(words.account.next, enabled = !busy, act = ::submit)
            Button(words.account.back, secondary = true, enabled = !busy, act = ::back)
        }
        return
    }

    Door(foot = { foot(); ways() }) {
        Title(words.account.signIn)
        ErrorBox(failure?.let { words.say(it) })
        IdField(gomId)
        Column {
            PasswordField(
                words.account.password, password, new = false, shown = shown, toggle = { shown = !shown }, onDone = ::submit,
                hint = if (forgot) words.account.forgotNote else null,
                aside = {
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End, verticalAlignment = Alignment.CenterVertically) {
                        LinkWords(words.account.forgot) { forgot = !forgot }
                    }
                },
            )
        }
        Button(words.account.signIn, enabled = !busy, act = ::submit)
    }
}
