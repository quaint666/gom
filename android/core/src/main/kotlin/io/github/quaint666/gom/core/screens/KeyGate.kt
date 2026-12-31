package io.github.quaint666.gom.core.screens

import androidx.activity.compose.LocalActivity
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.clearText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import io.github.quaint666.gom.core.Failure
import io.github.quaint666.gom.core.Gom
import io.github.quaint666.gom.core.Me
import io.github.quaint666.gom.core.e2e.KeyDone
import io.github.quaint666.gom.core.e2e.KeyFlows
import io.github.quaint666.gom.core.e2e.KeyState
import io.github.quaint666.gom.shared.Colours
import io.github.quaint666.gom.shared.Lists
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

private const val ENTER = "enter"
private const val SHOW = "show"
private const val SCAN = "scan"
private const val OVER = "over"
private const val UNUSED = "unused"

/**
 * Before the chats, where encryption is on (the web's `keys-gate.tsx`): a member without keys saves a recovery key, a phone
 * without them asks for it (E2E-13, E2E-14). A phone that holds keys shows its chats while the server is asked about them.
 */
@Composable
internal fun KeyGate(gom: Gom, me: Me, signOut: () -> Failure?, signedOut: () -> Unit, content: @Composable () -> Unit) {
    val flows = remember(gom, me.id) { keyFlows(gom) }
    val screens = gom.keyScreens
    var on by remember { mutableStateOf(gom.client.kept()?.let { it.limits["encryption"] == true }) }
    var holds by remember(me.id) { mutableStateOf<Boolean?>(null) }
    var state by remember(me.id) { mutableStateOf<KeyState?>(null) }
    var putOff by remember(me.id, screens.asked) { mutableStateOf(gom.kept.keysPutOff == me.id) }
    var tries by remember { mutableIntStateOf(0) }
    LaunchedEffect(Unit) {
        if (on == null) on = withContext(Dispatchers.IO) { gom.client.read()?.limits?.get("encryption") == true }
    }
    if (flows == null || on == false) {
        content()
        return
    }
    LaunchedEffect(me.id, on, screens.asked, tries) {
        if (on != true) return@LaunchedEffect
        state = null
        holds = withKeys(false) { gom.keys?.identity()?.userId == me.id }
        val found = withKeys(KeyState.Failed(Failure("unknown"))) { flows.state(me.id) }
        if (found == KeyState.Ready) {
            gom.kept.keysPutOff = null
            putOff = false
        }
        state = found
    }

    val now = state
    val unanswered = now == null || now is KeyState.Failed
    val open = now == KeyState.Ready || (holds == true && unanswered) || (putOff && (unanswered || now == KeyState.Enter))
    if (open) {
        val missing = putOff && now != KeyState.Ready
        val words = LocalWords.current
        Column(Modifier.fillMaxSize()) {
            if (missing) MissingBar(words.keys.missingBar, words.keys.enterNow) {
                gom.kept.keysPutOff = null
                screens.asked++
            }
            Box(Modifier.weight(1f).fillMaxWidth().then(if (missing) Modifier.consumeWindowInsets(WindowInsets.statusBars) else Modifier)) {
                content()
            }
        }
        return
    }
    // Whether this phone holds keys is being read: nothing yet, not a screen that is gone a moment later (UX-21).
    if (on == true && now == null && holds == null) return
    KeyDoor(gom, me, flows, now, again = { tries++ }, later = {
        gom.kept.keysPutOff = me.id
        putOff = true
    }, signOut, signedOut)
}

@Composable
private fun MissingBar(said: String, act: String, back: () -> Unit) {
    val look = LocalLook.current
    Row(
        Modifier.fillMaxWidth().background(look.colour(look.pair.btn)).statusBarsPadding().clickable(role = Role.Button, onClick = back)
            .heightIn(min = 48.dp).padding(horizontal = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        BasicText(said, Modifier.weight(1f), style = style(Colours.onBtn, 14))
        BasicText(act, Modifier.padding(start = 8.dp), style = style(Colours.onBtn, 14, FontWeight.SemiBold))
    }
}

/** The screens in front of the chats. [state] is null while the server is being asked. */
@Composable
private fun KeyDoor(gom: Gom, me: Me, flows: KeyFlows, state: KeyState?, again: () -> Unit, later: () -> Unit,
    signOut: () -> Failure?, signedOut: () -> Unit) {
    val words = LocalWords.current
    val screens = gom.keyScreens
    val scope = rememberCoroutineScope()
    var step by rememberSaveable { mutableStateOf(ENTER) }
    var busy by remember { mutableStateOf(false) }
    var failure by remember { mutableStateOf<Failure?>(null) }
    var wrong by remember { mutableStateOf(false) }
    var losing by remember { mutableStateOf<Int?>(null) }
    var untaken by remember { mutableStateOf<String?>(null) }
    val passwords = LocalPasswords.current
    val activity = LocalActivity.current
    val typed = remember { TextFieldState() }
    val password = remember { TextFieldState() }

    /** One act at a time (UX-2). */
    fun act(run: suspend () -> Unit) {
        if (busy) return
        busy = true
        failure = null
        wrong = false
        untaken = null
        scope.launch {
            run()
            busy = false
        }
    }

    fun ended(done: KeyDone) {
        when (done) {
            KeyDone.Done -> {
                screens.clear()
                screens.asked++
            }
            KeyDone.Wrong -> wrong = true
            KeyDone.Unused -> {
                screens.clear()
                step = UNUSED
            }
            is KeyDone.Failed -> failure = done.failure
        }
    }

    val failed = KeyDone.Failed(Failure("unknown"))

    @Composable
    fun Leave() {
        losing?.let { Note(words.common.unsentLost(it)) }
        SmallButton(words.common.signOut) {
            act {
                val count = withContext(Dispatchers.IO) { gom.chats.outbox().size }
                if (count > 0 && losing == null) {
                    losing = count
                } else {
                    val refused = withContext(Dispatchers.IO) { signOut() }
                    if (refused == null) signedOut() else failure = refused
                }
            }
        }
    }

    // A new key belongs to a setup, or to starting over once its password is typed.
    if (step != UNUSED && state == KeyState.Setup && screens.new == null) {
        LaunchedEffect(Unit) { screens.new = withKeys(null) { flows.newKey(me.id) } }
    }

    Door {
        val new = screens.new
        when {
            state == null -> Hint(words.common.loading, centred = true)
            step == UNUSED -> {
                ErrorBox(words.keys.unused)
                Button(words.keys.understood) {
                    step = ENTER
                    again()
                }
                Leave()
            }
            state == KeyState.Unused -> {
                ErrorBox(words.keys.unused)
                Button(words.keys.understood) {
                    act {
                        withKeys(Unit) { flows.discard() }
                        again()
                    }
                }
                Leave()
            }
            state is KeyState.Failed -> {
                ErrorBox(words.sayKeys(state.failure))
                Button(words.common.retry, act = again)
                Leave()
            }
            state == KeyState.Setup -> {
                if (new != null) NewKeyContent(new.recoveryKey, words.keyName(me.gomId, new.made), busy, failure) {
                    act { ended(withKeys(failed) { flows.setUp(new) }) }
                }
                Leave()
            }
            step == SHOW -> {
                ShowCodeContent(flows, me.id) { screens.asked++ }
                Button(words.common.back, secondary = true) { step = ENTER }
            }
            step == SCAN -> {
                ScanForKeysContent(flows, me.id, done = { screens.asked++ }, back = { step = ENTER })
                Leave()
            }
            step == OVER && new != null && screens.password != null -> {
                NewKeyContent(new.recoveryKey, words.keyName(me.gomId, new.made), busy, failure) {
                    act {
                        val done = withKeys(failed) { flows.startOver(new, screens.replaces, screens.password.orEmpty()) }
                        ended(done)
                        // A wrong password goes back to where it is typed; the same new key is kept for the next try.
                        val code = (done as? KeyDone.Failed)?.failure?.code
                        if (code == "wrong_password" || code == "too_many_attempts") screens.password = null
                    }
                }
                Leave()
            }
            step == OVER && new != null -> {
                Hidden()
                Title(words.keys.overTitle)
                Lead(words.keys.overNote)
                Lead(words.keys.overElsewhere)
                ErrorBox(failure?.let { words.sayKeys(it) })
                fun begin() {
                    val entered = password.text.toString()
                    if (entered.isEmpty()) return
                    // Said before a new key is shown, not after it is saved (E2E-18).
                    if (Regex(Lists.RECOVERY_KEY_AS_WRITTEN).matches(entered.trim())) {
                        failure = Failure("recovery_key")
                        return
                    }
                    failure = null
                    screens.password = entered
                    password.clearText()
                }
                SecretField(words.keys.password, password, ::begin)
                Button(words.keys.makeNew, act = ::begin)
                Button(words.common.back, secondary = true) {
                    password.clearText()
                    failure = null
                    step = ENTER
                }
            }
            else -> {
                Hidden()
                Title(words.keys.enterTitle)
                Lead(words.keys.enterNote)
                if (wrong) ErrorBox(words.keys.enterWrong)
                ErrorBox(failure?.let { words.sayKeys(it) })
                fun open() = act { ended(withKeys(failed) { flows.restore(me.id, typed.text.toString()) }) }
                SecretField(words.keys.recoveryKey, typed, ::open)
                Hint(words.keys.enterHint)
                Button(words.keys.open, enabled = !busy, act = ::open)
                // Saved there on the old phone (E2E-3): what is picked is tried as a typed one is, and only here (E2E-14, E2E-18).
                Button(words.app.keyFromManager, secondary = true, enabled = !busy) {
                    act {
                        when (val taken = activity?.let { passwords.take(it) }) {
                            is TakenKey.Key -> ended(withKeys(failed) { flows.restore(me.id, taken.key) })
                            TakenKey.None -> untaken = words.app.keyNoneSaved
                            TakenKey.NoManager -> untaken = words.app.keyNoManager
                            TakenKey.Cancelled, null -> {}
                        }
                    }
                }
                untaken?.let { Hint(it) }
                Button(words.link.scanComputer, secondary = true) { step = SCAN }
                Button(words.link.get, secondary = true) { step = SHOW }
                Button(words.keys.later, secondary = true, act = later)
                // The keys to be replaced are the ones held now: the key made here replaces those, and none set up after.
                Button(words.keys.lost, secondary = true, enabled = !busy) {
                    act {
                        val server = withKeys(null) { flows.current() }
                        val next = if (server == null) null else withKeys(null) { flows.newKey(me.id) }
                        if (next == null) {
                            failure = flows.lastFailure
                        } else {
                            screens.replaces = server?.accountKey
                            screens.password = null
                            screens.new = next
                            step = OVER
                        }
                    }
                }
                Leave()
            }
        }
    }
}
