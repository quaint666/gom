package io.github.quaint666.gom.core.screens

import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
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
import io.github.quaint666.gom.core.DoorLink
import io.github.quaint666.gom.core.Gom
import io.github.quaint666.gom.core.UpdateGate
import io.github.quaint666.gom.core.UpdateScreen
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** What the screens show of a person: nothing until the server, or this phone's lack of a sign-in, has answered (UX-3). */
private data class Shown(val state: Account.State, val backupCode: String? = null)

/**
 * The native app, from the first screen: the doors (sign-in, joining, a link's screen) and a member's chats. [link] is the Gom link the app was opened with, until [linkDone]; [browse] opens an address outside the app, [update]
 * the app's page where a new release is. [tapped] is the path of the notification the app was opened by, until [tappedDone].
 */
@Composable
fun GomScreens(gom: Gom, browse: (Uri) -> Unit, update: () -> Unit, link: DoorLink? = null, linkDone: () -> Unit = {},
    tapped: String? = null, tappedDone: () -> Unit = {}) {
    val appearance = remember(gom) { Appearance(gom.kept) }
    var tooOld by remember { mutableStateOf(gom.http.tooOld) }
    /** How often a backup code has been said saved. */
    var saves by remember { mutableIntStateOf(0) }
    // After an update from the web-view app the sign-in is still in its web view: nothing is shown until it has been looked for.
    var shown by remember { mutableStateOf(if (gom.account.signedIn || gom.upgrade?.done == false) null else Shown(Account.State.SignedOut)) }
    var page by rememberSaveable { mutableStateOf<String?>(null) }
    var joining by rememberSaveable { mutableStateOf(false) }
    // The group of the welcome screen still to be seen, empty for none named; null when there is no welcome to show.
    var welcome by rememberSaveable { mutableStateOf<String?>(null) }
    // The welcome screen's way to the person's picture was taken: Settings opens at the profile (INV-11).
    var toPicture by rememberSaveable { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val kept = rememberSaveableStateHolder()

    suspend fun refresh() {
        // A member's chats are on screen before the server is asked, or without it (MSG-62).
        if (shown == null) {
            shown = withContext(Dispatchers.IO) {
                gom.account.keptMe()?.let { Shown(Account.State.SignedIn(it), gom.account.backupCode(it.id)) }
            }
            if (shown != null) appearance.reload()
        }
        val before = saves
        var asked = withContext(Dispatchers.IO) {
            gom.carryOver()
            val state = gom.account.state()
            Shown(state, (state as? Account.State.SignedIn)?.let { gom.account.backupCode(it.me.id) })
        }
        // Said saved while this was on its way: what was read before that does not bring the code back (ACC-40).
        if (saves != before) asked = asked.copy(backupCode = null)
        // With no answer, what is on screen from the phone stays; the list says that there is no connection.
        if (asked.state !is Account.State.Unreachable || shown?.state !is Account.State.SignedIn) shown = asked
        appearance.reload()
        tooOld = gom.http.tooOld
    }

    fun signedOut() {
        tappedDone()
        welcome = null
        toPicture = false
        shown = Shown(Account.State.SignedOut)
    }

    /** Asks again who is signed in; someone who was waiting and is now a member is welcomed (INV-11). */
    suspend fun check() {
        val waited = (shown?.state as? Account.State.SignedIn)?.me?.standing?.let { it != "member" } == true
        refresh()
        if (waited && (shown?.state as? Account.State.SignedIn)?.me?.standing == "member") welcome = ""
    }

    LaunchedEffect(Unit) {
        withContext(Dispatchers.IO) { gom.client.opening() }
        tooOld = gom.http.tooOld
    }
    // On coming back: a session ended meanwhile leads to sign-in (ACC-36).
    LifecycleResumeEffect(Unit) {
        val asked = scope.launch { check() }
        onPauseOrDispose { asked.cancel() }
    }

    CompositionLocalProvider(LocalAppearance provides appearance, LocalBrowse provides browse) { GomLook(appearance.language, appearance.palette, appearance.shade) {
        val words = LocalWords.current
        Box(Modifier.statusBarFilled().emptyPressClosesKeyboard(), propagateMinConstraints = true) { WithCallBar(gom.calls) { UpdateGate(tooOld, update = {
            UpdateScreen(words, appearance.palette, gom.account::signOutResult, onSignedOut = ::signedOut, update)
        }) {
            val open = page
            if (open != null) {
                PublicPageScreen(gom, open, LocalLanguage.current, close = { page = null }, browse)
                return@UpdateGate
            }
            val now = shown ?: return@UpdateGate
            val foot = @Composable {
                LanguageChoice(LocalLanguage.current) { appearance.speak(it) }
                PublicLinks { page = it }
            }
            val me = (now.state as? Account.State.SignedIn)?.me

            /** The link's screen has done its work, or the person leaves it. */
            fun closeLink() {
                link?.let { kept.removeState(it.toString()) }
                linkDone()
            }

            /** In, by an invite or a reset link: nothing of the form stays. */
            fun entered(group: String?, isNew: Boolean) {
                closeLink()
                kept.removeState("sign-in")
                joining = false
                if (isNew) welcome = group.orEmpty()
                shown = null
                scope.launch { refresh() }
            }

            // Someone waiting for the owner sees only that, whatever was opened (ACC-18).
            if (me != null && me.standing != "member") {
                WaitingScreen(gom, me, check = { check() }, gone = ::signedOut) { page = it }
            } else if (link is DoorLink.Join) {
                // Signed in, Back leaves the link's screen for the chats, not the app (ACC-38).
                BackHandler(enabled = me != null, onBack = ::closeLink)
                kept.SaveableStateProvider(link.toString()) {
                    JoinScreen(gom, link.token, joined = { entered(it, isNew = true) }, signIn = ::closeLink, read = { page = it }, foot = foot)
                }
            } else if (link is DoorLink.Reset) {
                BackHandler(enabled = me != null, onBack = ::closeLink)
                kept.SaveableStateProvider(link.toString()) {
                    ResetScreen(gom, link.token, saved = { entered(null, isNew = false) }, signIn = ::closeLink, foot = foot)
                }
            } else when (val state = now.state) {
                Account.State.SignedOut -> if (joining) {
                    kept.SaveableStateProvider("sign-up") {
                        SignUpScreen(gom, sent = {
                            joining = false
                            kept.removeState("sign-up")
                            scope.launch { refresh() }
                        }, back = { joining = false }, read = { page = it }, foot = foot)
                    }
                } else {
                    kept.SaveableStateProvider("sign-in") {
                        var open by remember { mutableStateOf(false) }
                        LaunchedEffect(Unit) { open = withContext(Dispatchers.IO) { gom.doors.signUpOpen() } }
                        SignInScreen(
                            { id, password, code -> gom.account.signIn(id, password, code).also { tooOld = gom.http.tooOld } },
                            done = {
                                // Nothing typed stays for the next person who signs out of this phone.
                                kept.removeState("sign-in")
                                scope.launch { refresh() }
                            },
                            foot = { LanguageChoice(LocalLanguage.current) { appearance.speak(it) } },
                        ) {
                            if (open) {
                                Hint(words.account.noAccount, centred = true)
                                Button(words.account.askToJoin, secondary = true) { joining = true }
                            } else {
                                Hint(words.account.invitedOnly, centred = true)
                            }
                            PublicLinks { page = it }
                        }
                    }
                }
                is Account.State.Unreachable -> CannotReachScreen(retry = { check() }) {
                    LanguageChoice(LocalLanguage.current) { appearance.speak(it) }
                }
                is Account.State.SignedIn -> {
                    val code = now.backupCode
                    val into = welcome
                    if (code != null) {
                        BackupCodeScreen(code) {
                            saves++
                            gom.account.backupCodeSaved()
                            shown = now.copy(backupCode = null)
                        }
                    } else if (state.me.termsNeeded) {
                        TermsScreen(gom, accepted = { scope.launch { refresh() } }, gone = ::signedOut) { page = it }
                    } else if (into != null) {
                        WelcomeScreen(gom, state.me.displayName, into, help = { page = "help" }, picture = {
                            toPicture = true
                            welcome = null
                        }) { welcome = null }
                    } else if (link is DoorLink.Add) {
                        BackHandler(onBack = ::closeLink)
                        kept.SaveableStateProvider(link.toString()) { AddScreen(gom, link.gomId, leave = ::closeLink) }
                    } else {
                        KeyGate(gom, state.me, gom.account::signOut, ::signedOut) {
                            ChatsHome(gom, state.me, gom.account::signOut, ::signedOut, { scope.launch { check() } }, tapped, tappedDone,
                                toPicture = toPicture, atPicture = { toPicture = false })
                        }
                    }
                }
            }
        } } }
    } }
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
