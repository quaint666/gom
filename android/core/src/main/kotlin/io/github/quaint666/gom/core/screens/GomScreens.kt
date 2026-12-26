package io.github.quaint666.gom.core.screens

import android.net.Uri
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleResumeEffect
import io.github.quaint666.gom.core.Account
import io.github.quaint666.gom.core.Failure
import io.github.quaint666.gom.core.Gom
import io.github.quaint666.gom.core.Me
import io.github.quaint666.gom.core.UpdateGate
import io.github.quaint666.gom.core.UpdateScreen
import io.github.quaint666.gom.core.say
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** What the screens show of a person: nothing until the server, or this phone's lack of a sign-in, has answered (UX-3). */
private data class Shown(val state: Account.State, val backupCode: String? = null)

/**
 * The native app, from the first screen: sign-in while signed out (ACC-36), and until the chats are built, who is signed in.
 * [browse] opens an address outside the app, [update] the app's page where a new release is.
 */
@Composable
fun GomScreens(gom: Gom, browse: (Uri) -> Unit, update: () -> Unit) {
    var language by remember { mutableStateOf(gom.kept.language) }
    var palette by remember { mutableStateOf(gom.kept.palette) }
    var tooOld by remember { mutableStateOf(gom.http.tooOld) }
    var shown by remember { mutableStateOf(if (gom.account.signedIn) null else Shown(Account.State.SignedOut)) }
    var page by rememberSaveable { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    val kept = rememberSaveableStateHolder()

    suspend fun refresh() {
        shown = withContext(Dispatchers.IO) {
            val state = gom.account.state()
            Shown(state, (state as? Account.State.SignedIn)?.let { gom.account.backupCode(it.me.id) })
        }
        language = gom.kept.language
        palette = gom.kept.palette
        tooOld = gom.http.tooOld
    }

    LaunchedEffect(Unit) {
        withContext(Dispatchers.IO) { gom.client.read() }
        tooOld = gom.http.tooOld
    }
    // On coming back: a session ended meanwhile leads to sign-in (ACC-36).
    LifecycleResumeEffect(Unit) {
        val asked = scope.launch { refresh() }
        onPauseOrDispose { asked.cancel() }
    }

    GomLook(language, palette) {
        val words = LocalWords.current
        UpdateGate(tooOld, update = {
            UpdateScreen(words, palette, gom.account::signOutResult, onSignedOut = { shown = Shown(Account.State.SignedOut) }, update)
        }) {
            val open = page
            if (open != null) {
                PublicPageScreen(gom.origin, open, LocalLanguage.current, close = { page = null }, browse)
                return@UpdateGate
            }
            val now = shown ?: return@UpdateGate
            when (val state = now.state) {
                Account.State.SignedOut -> kept.SaveableStateProvider("sign-in") {
                    SignInScreen(
                        { id, password, code -> gom.account.signIn(id, password, code).also { tooOld = gom.http.tooOld } },
                        done = {
                            // Nothing typed stays for the next person who signs out of this phone.
                            kept.removeState("sign-in")
                            scope.launch { refresh() }
                        },
                        foot = { LanguageChoice(LocalLanguage.current) { gom.kept.language = it; language = it } },
                    ) { PublicLinks { page = it } }
                }
                is Account.State.Unreachable -> Door(centred = true) {
                    ErrorBox(words.say(state.failure))
                    Button(words.common.retry) { scope.launch { refresh() } }
                }
                is Account.State.SignedIn -> {
                    val code = now.backupCode
                    if (code != null) {
                        BackupCodeScreen(code) {
                            gom.account.backupCodeSaved()
                            shown = now.copy(backupCode = null)
                        }
                    } else {
                        Home(state.me, gom.account::signOut) { shown = Shown(Account.State.SignedOut) }
                    }
                }
            }
        }
    }
}

@Composable
private fun PublicLinks(open: (String) -> Unit) {
    val words = LocalWords.current
    // As the pages': a link that does not fit goes to the next line whole.
    FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally)) {
        LinkWords(words.help.link) { open("help") }
        LinkWords(words.account.policy) { open("privacy") }
        LinkWords(words.terms.link) { open("terms") }
    }
}

/** Who is signed in, until the chat list is built. */
@Composable
private fun Home(me: Me, signOut: () -> Failure?, signedOut: () -> Unit) {
    val words = LocalWords.current
    val scope = rememberCoroutineScope()
    var busy by remember { mutableStateOf(false) }
    var failure by remember { mutableStateOf<Failure?>(null) }
    Door(centred = true) {
        Title(me.displayName)
        Lead("@${me.gomId}", centred = true)
        ErrorBox(failure?.let { words.say(it) })
        Button(words.common.signOut, secondary = true, enabled = !busy) {
            busy = true
            failure = null
            scope.launch {
                val refused = withContext(Dispatchers.IO) { signOut() }
                if (refused == null) signedOut() else { failure = refused; busy = false }
            }
        }
    }
}
