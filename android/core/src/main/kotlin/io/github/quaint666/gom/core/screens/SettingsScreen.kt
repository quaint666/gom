package io.github.quaint666.gom.core.screens

import androidx.activity.compose.BackHandler
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.runtime.setValue
import androidx.core.net.toUri
import androidx.lifecycle.compose.LifecycleResumeEffect
import io.github.quaint666.gom.core.ClientFacts
import io.github.quaint666.gom.core.Failure
import io.github.quaint666.gom.core.Gom
import io.github.quaint666.gom.core.Me
import io.github.quaint666.gom.core.owner.ManageApi
import io.github.quaint666.gom.core.owner.OwnerApi
import io.github.quaint666.gom.core.say
import io.github.quaint666.gom.core.settings.Blocked
import io.github.quaint666.gom.core.settings.Profile
import io.github.quaint666.gom.core.settings.Session
import io.github.quaint666.gom.core.settings.SettingsApi
import io.github.quaint666.gom.core.stickers.StickerPacks
import io.github.quaint666.gom.shared.Words
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

internal const val PROFILE = "profile"
private const val APPEARANCE = "appearance"
private const val PRIVACY = "privacy"
private const val NOTIFICATIONS = "notifications"
private const val KEYS = "keys"
private const val FILES = "files"
internal const val ACCOUNT = "account"

/** What Settings has read of the server, asked again each time it comes to the front, so that each row says how it is set now. */
@Stable
internal class SettingsData(val api: SettingsApi) {
    var profile by mutableStateOf<Profile?>(null)
    var blocked by mutableStateOf<List<Blocked>?>(null)
    var sessions by mutableStateOf<List<Session>?>(null)
    /** The server's release and where its source is, each empty when not said (SET-11). */
    var release by mutableStateOf<String?>(null)
    var source by mutableStateOf<String?>(null)
    /** How many sticker packs the person made; null until known. */
    var myPacks by mutableStateOf<Int?>(null)
    /** The server's limits, as last heard. */
    var limits by mutableStateOf<Map<String, Any>>(emptyMap())
    /** For the owner's rows: how many ask to join and whether asking is open, and how many wrote; null until known. */
    var waiting by mutableStateOf<Pair<Int, Boolean>?>(null)
    var contactCount by mutableStateOf<Int?>(null)
    /** A public page is open over Settings, which has no tabs under it. */
    var reading by mutableStateOf(false)
    /** What the files kept on this phone take (MED-46). */
    var filesSize by mutableLongStateOf(0L)

    /** Fills in what was last heard, before anything is asked (UX-21). Reads the phone's own disk. */
    fun seed(gom: Gom): SettingsData {
        gom.client.kept()?.let { told(it) }
        profile = api.keptProfile()
        blocked = api.keptBlocked()
        sessions = api.keptSessions()
        myPacks = api.keptPacks()
        waiting = api.keptWaiting()
        contactCount = api.keptContacts()
        filesSize = gom.media.size()
        return this
    }

    private fun told(facts: ClientFacts) {
        limits = facts.limits
        release = facts.release.takeIf(String::isNotBlank)
        source = facts.source?.takeIf(String::isNotBlank)
    }

    /** The devices signed in, asked again after one is ended or the password changes (ACC-21). */
    suspend fun loadSessions() {
        withContext(Dispatchers.IO) { api.sessions() }?.let { sessions = it }
    }

    /** [askWho] is false on opening the app, which has just asked who this is (PLT-57). */
    suspend fun load(gom: Gom, appearance: Appearance, askWho: Boolean = true) {
        // Asked at the start and when the socket connects, so what is kept is it.
        withContext(Dispatchers.IO) { gom.client.kept() ?: gom.client.opening() }?.let { told(it) }
        // Each on its own, so that none waits for another.
        coroutineScope {
            launch { filesSize = withContext(Dispatchers.IO) { gom.media.size() } }
            launch {
                withContext(Dispatchers.IO) { if (askWho) api.profile() else api.keptProfile() }?.let {
                    profile = it
                    appearance.paint(it.palette)
                    appearance.background(it.pattern)
                }
            }
            launch { withContext(Dispatchers.IO) { api.blocked() }?.let { blocked = it } }
            launch { loadSessions() }
            launch {
                withContext(Dispatchers.IO) {
                    StickerPacks { method, path, body -> gom.http.send(method, path, body) }.all().packs
                        ?.count { it.mine }?.also(api::keepPacks)
                }?.let { myPacks = it }
            }
        }
    }
}

/**
 * Settings: a list of parts, each a screen of its own with a way back, each row saying how that part is set now (SET-14). The
 * owner's parts are screens here too (OWN-15); only the owner is shown any of them (SET-3). [start] is the part to open at;
 * [notMe] says that a sign-in was just answered with "Not me", which leads to the password (ACC-26).
 */
@Composable
internal fun SettingsScreen(gom: Gom, me: Me, unsent: () -> Int, signOut: () -> Failure?, signedOut: () -> Unit, start: String? = null,
    notMe: Boolean = false,
    data: SettingsData = remember(me.id) { SettingsData(SettingsApi(gom.http, gom.chats)).seed(gom) }) {
    val words = LocalWords.current
    val appearance = LocalAppearance.current
    val owner = remember(me.id) { OwnerData(OwnerApi(gom.http), ManageApi(gom.http, gom.seen.pages)) }
    var part by rememberSaveable { mutableStateOf(start) }
    var page by rememberSaveable { mutableStateOf<String?>(null) }
    val kept = rememberSaveableStateHolder()
    val scope = rememberCoroutineScope()
    LifecycleResumeEffect(data) {
        val asked = scope.launch {
            data.load(gom, appearance)
            // For what the owner's rows say.
            if (data.profile?.let { it.owner && it.twoStep } == true) {
                owner.loadRequests()
                owner.requests?.let { list ->
                    val count = list.requests.count { !it.refused }
                    data.waiting = count to list.open
                    withContext(Dispatchers.IO) { data.api.keepWaiting(count, list.open) }
                }
                owner.loadContacts()
                owner.contacts?.let { all ->
                    data.contactCount = all.size
                    withContext(Dispatchers.IO) { data.api.keepContacts(all.size) }
                }
                owner.count()
            }
        }
        onPauseOrDispose { asked.cancel() }
    }

    val open = page
    if (open != null) {
        DisposableEffect(data) {
            data.reading = true
            onDispose { data.reading = false }
        }
        PublicPageScreen(gom, open, LocalLanguage.current, close = { page = null }, LocalBrowse.current, fromSettings = true)
        return
    }
    // A member asking for an owner's screen gets the menu (SET-3).
    val shown = part.takeUnless { it in OWNER_PARTS && data.profile?.owner == false }
    if (shown != null) BackHandler { part = null }
    kept.SaveableStateProvider(shown ?: "menu") {
        val back = { part = null }
        when (shown) {
            PROFILE -> ProfilePart(gom, data, back)
            APPEARANCE -> AppearancePart(data, back)
            MY_STICKERS -> MyStickersScreen(gom, null, words.common.backToSettings, back, counted = { data.myPacks = it })
            PRIVACY -> PrivacyPart(data, back)
            NOTIFICATIONS -> NotificationsPart(gom, back)
            KEYS -> EncryptionPart(gom, me, back)
            FILES -> FilesPart(gom, me.id, data, back)
            ACCOUNT -> AccountPart(gom, me, data, notMe, back, signedOut, replaceKeys = { part = KEYS })
            REQUESTS, CONTACT -> OwnerPart(shown.orEmpty(), data, owner, back, account = { part = ACCOUNT })
            OWNER_INVITES -> OwnerGate(words.owner.invites, data, back, { part = ACCOUNT }) {
                InvitesPart(owner.manage, owner.api::groups, gom.origin, data.limits, back)
            }
            OWNER_MEMBERS -> OwnerGate(words.owner.members, data, back, { part = ACCOUNT }) { MembersPart(owner.manage, gom.origin, data.limits, back) }
            OWNER_PACKS -> OwnerGate(words.owner.stickers, data, back, { part = ACCOUNT }) {
                PacksPart(owner.manage, gom.stickers, me.gomId, me.displayName, back)
            }
            OWNER_REPORTS -> OwnerGate(words.owner.reports, data, back, { part = ACCOUNT }) { ReportsPart(owner.manage, data.limits, back) }
            OWNER_STORAGE -> OwnerGate(words.settings.storage, data, back, { part = ACCOUNT }) { StoragePart(owner.manage, back) }
            else -> SettingsPage(words.common.settings, back = null) {
                Menu(gom, me, data, owner, unsent, signOut, signedOut, choose = { part = it }, read = { page = it })
            }
        }
    }
}

private fun schemeName(words: Words, scheme: String?) = when (scheme) {
    "light" -> words.settings.schemeLight
    "dark" -> words.settings.schemeDark
    else -> words.settings.schemeSystem
}

@Composable
private fun Menu(gom: Gom, me: Me, data: SettingsData, owner: OwnerData, unsent: () -> Int, signOut: () -> Failure?, signedOut: () -> Unit, choose: (String) -> Unit,
    read: (String) -> Unit) {
    val words = LocalWords.current
    val appearance = LocalAppearance.current
    val browse = LocalBrowse.current
    val profile = data.profile
    ProfileCard(gom, profile?.displayName ?: me.displayName, me.gomId, profile?.avatar, profile?.cover) { choose(PROFILE) }
    NavGroup {
        NotificationsRow(gom) { choose(NOTIFICATIONS) }
        NavRow(NavIcons.appearance, words.settings.appearanceAndLanguage, listOf(
            schemeName(words, appearance.shade.scheme), paletteName(words, appearance.palette),
            if (LocalLanguage.current == "en") "English" else "Tiếng Việt",
        ).joinToString(" · ")) { choose(APPEARANCE) }
        NavRow(NavIcons.stickers, words.settings.myStickers, data.myPacks?.let { words.settings.stickersSummary(it) } ?: " ") { choose(MY_STICKERS) }
        NavRow(NavIcons.privacy, words.settings.privacy, profile?.let { words.settings.receiptsSummary(it.receipts) } ?: " ") { choose(PRIVACY) }
        NavRow(NavIcons.account, words.settings.account, data.sessions?.let { words.settings.accountSummary(it.size) } ?: " ") { choose(ACCOUNT) }
        // With encryption off nothing about keys is shown (E2E-12).
        if (gom.keys != null && data.limits["encryption"] == true) NavRow(NavIcons.keys, words.keys.title, words.keys.summary) { choose(KEYS) }
        NavRow(NavIcons.files, words.settings.files, room(data.filesSize, words.locale)) { choose(FILES) }
    }
    if (profile?.owner == true) {
        SectionTitle(words.settings.ownerHeading)
        if (!profile.twoStep) Hint(words.settings.ownerNeedsTwoStep)
        NavGroup {
            NavRow(NavIcons.invites, words.owner.invites, owner.invites?.let { words.settings.invitesSummary(it) } ?: " ") { choose(OWNER_INVITES) }
            // What the screen itself has read is newer than what the menu last counted.
            val waiting = owner.requests?.let { list -> list.requests.count { !it.refused } to list.open } ?: data.waiting
            NavRow(NavIcons.people, words.owner.signUp, waiting?.let { (count, open) -> words.settings.requestsSummary(count, open) } ?: " ") {
                choose(REQUESTS)
            }
            NavRow(NavIcons.people, words.owner.members, owner.members?.let { words.settings.membersSummary(it) } ?: " ") { choose(OWNER_MEMBERS) }
            NavRow(NavIcons.packs, words.owner.stickers, owner.packs?.let { words.settings.stickersSummary(it) } ?: " ") { choose(OWNER_PACKS) }
            NavRow(NavIcons.contact, words.owner.contactHeading, (owner.contacts?.size ?: data.contactCount)?.let { words.settings.contactSummary(it) } ?: " ") {
                choose(CONTACT)
            }
            NavRow(NavIcons.reports, words.owner.reports, owner.reports?.let { words.settings.reportsSummary(it) } ?: " ") { choose(OWNER_REPORTS) }
            NavRow(NavIcons.storage, words.settings.storage, words.settings.storageSummary) { choose(OWNER_STORAGE) }
        }
    }
    NavGroup {
        NavRow(NavIcons.whatsNew, words.whatsNew.title, data.release?.let { words.whatsNew.latest(it) } ?: " ") { read("whats-new") }
    }
    NavGroup {
        NavRow(NavIcons.help, words.help.link) { read("help") }
        NavRow(NavIcons.policy, words.settings.policyRow) { read("privacy") }
        NavRow(NavIcons.terms, words.terms.link) { read("terms") }
        data.source?.let { source -> NavRow(NavIcons.source, words.settings.sourceRow) { browse(source.toUri()) } }
    }
    // The server's release, and the app's own, which may be behind it (PLT-2).
    Hint(listOfNotNull(data.release?.let { "v$it" }, words.settings.appVersion(gom.http.release)).joinToString(" · "), centred = true)
    SignOutButton(unsent, signOut, signedOut)
}

@Composable
private fun SignOutButton(unsent: () -> Int, signOut: () -> Failure?, signedOut: () -> Unit) {
    val words = LocalWords.current
    val scope = rememberCoroutineScope()
    var busy by remember { mutableStateOf(false) }
    var failure by remember { mutableStateOf<Failure?>(null) }
    /** How many unsent messages signing out would lose, once it has been said (ACC-27). */
    var losing by remember { mutableStateOf<Int?>(null) }
    ErrorBox(failure?.let { words.say(it) })
    losing?.let { Note(words.common.unsentLost(it)) }
    if (losing != null) Button(words.common.cancel, secondary = true) { losing = null }
    Button(words.common.signOut, secondary = true, enabled = !busy, icon = NavIcons.leave.strokes) {
        val count = unsent()
        if (count > 0 && losing == null) {
            losing = count
            return@Button
        }
        busy = true
        failure = null
        scope.launch {
            val refused = withContext(Dispatchers.IO) { signOut() }
            if (refused == null) signedOut() else { failure = refused; busy = false }
        }
    }
}
