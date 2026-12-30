package io.github.quaint666.gom.core.screens

import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.clearText
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import io.github.quaint666.gom.core.Failure
import io.github.quaint666.gom.core.Gom
import io.github.quaint666.gom.core.chats.Person
import io.github.quaint666.gom.core.contacts.Asked
import io.github.quaint666.gom.core.contacts.Blocked
import io.github.quaint666.gom.core.contacts.Card
import io.github.quaint666.gom.core.contacts.ContactsApi
import io.github.quaint666.gom.core.contacts.FriendLists
import io.github.quaint666.gom.core.contacts.ReportTarget
import io.github.quaint666.gom.core.contacts.Request
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.withContext

/** The notice that someone asked to be friends, or became one; it goes by itself after [stays] milliseconds (FRD-10). */
sealed class FriendNotice(val name: String, val stays: Long) {
    class Asked(name: String) : FriendNotice(name, 8_000L)
    class Friends(name: String, val gomId: String) : FriendNotice(name, 6_000L)
}

/** Unfriending and blocking ask first (FRD-9). */
class Sure(val friend: Person, val block: Boolean)

/** The page of Contacts on screen: the list itself, adding a friend, the requests, or one friend. */
object ContactsPages {
    const val LIST = ""
    const val ADD = "add"
    const val REQUESTS = "requests"
    private const val FRIEND = "friend:"

    fun friend(gomId: String) = FRIEND + gomId

    fun friendOf(page: String): String? = if (page.startsWith(FRIEND)) page.removePrefix(FRIEND) else null
}

/**
 * What Contacts, the cards and the friend notices share: the lists as last read, what is open, and the acts. [news] goes up when
 * they are to be read again.
 */
@Stable
class ContactsHolder(
    val api: ContactsApi, private val scope: CoroutineScope, val friendRows: LazyListState, val groupRows: LazyListState,
    val search: TextFieldState, val friendId: TextFieldState, pageState: MutableState<String>, groupsState: MutableState<Boolean>,
) {
    var page by pageState
    /** The Groups tab is chosen. */
    var groups by groupsState

    var lists by mutableStateOf<FriendLists?>(null)
        private set
    var blocked by mutableStateOf<List<Blocked>>(emptyList())
        private set
    var news by mutableIntStateOf(0)
        private set
    var error by mutableStateOf<Failure?>(null)
    /** What adding a friend said (CON-7). */
    var status by mutableStateOf<Asked.Done?>(null)
    var statusFor by mutableStateOf("")
        private set

    /** Whose card is open, the request whose card is open, and what is being reported. */
    var card by mutableStateOf<String?>(null)
        private set
    var request by mutableStateOf<Request?>(null)
    var report by mutableStateOf<ReportTarget?>(null)
    var sure by mutableStateOf<Sure?>(null)
    var notice by mutableStateOf<FriendNotice?>(null)

    /** What each card said last, so that one opened again is drawn whole at once while it is read anew, as the page's. */
    val seen = mutableMapOf<String, Card>()

    /** The people an act is under way for: a second tap sends nothing (UX-2). */
    private val underWay = mutableSetOf<String>()

    fun changed() {
        news++
    }

    /** Reads the lists; someone who was not there at the last reading is announced (FRD-10). A failure keeps what is held. */
    private var loadedFor: Pair<Int, Int>? = null

    /**
     * Reads the lists for what has been told of so far, once: begun again for the same, it does not ask again (PLT-57). What is
     * under way ends and is kept even when the screen that asked has moved on.
     */
    suspend fun loadFor(told: Int) {
        val now = told to news
        if (now == loadedFor) return
        loadedFor = now
        withContext(NonCancellable) { load() }
    }

    suspend fun load() {
        val now = withContext(Dispatchers.IO) { api.lists() } ?: return
        val was = lists
        lists = now
        if (was != null) announce(was, now)
        val open = ContactsPages.friendOf(page)
        // A friend's page closes when they stop being one (CON-3).
        if (open != null && now.friends.none { it.gomId == open }) page = ContactsPages.LIST
        // A request that has been answered or withdrawn elsewhere has no card to answer.
        request?.let { asked -> if (now.incoming.none { it.gomId == asked.gomId }) request = null }
    }

    suspend fun loadBlocked() {
        withContext(Dispatchers.IO) { api.blocked() }?.let { blocked = it }
    }

    private fun announce(was: FriendLists, now: FriendLists) {
        val friend = now.friends.firstOrNull { new -> was.friends.none { it.gomId == new.gomId } }
        val asker = now.incoming.lastOrNull { new -> !new.quiet && was.incoming.none { it.gomId == new.gomId } }
        if (friend != null) {
            if ((notice as? FriendNotice.Friends)?.gomId != friend.gomId) notice = FriendNotice.Friends(friend.name, friend.gomId)
        } else if (asker != null) notice = FriendNotice.Asked(asker.name)
    }

    fun openCard(userId: String) {
        error = null
        card = userId
    }

    fun closeCard() {
        card = null
        error = null
    }

    fun open(to: String) {
        error = null
        status = null
        page = to
    }

    /** An act on [who]; [done] runs when the server took it. The lists are read again either way: what was acted on may be gone. */
    fun act(who: String, done: () -> Unit = {}, run: () -> Failure?) {
        if (!underWay.add(who)) return
        error = null
        scope.launch {
            val refused = withContext(Dispatchers.IO) { run() }
            underWay.remove(who)
            error = refused
            if (refused == null) done()
            changed()
        }
    }

    /** Accepts a request: the card closes and a line says you are friends (FRD-10). */
    fun accept(from: Request) = act(from.gomId, done = {
        request = null
        notice = FriendNotice.Friends(from.name, from.gomId)
    }) { api.accept(from.gomId) }

    fun decline(from: Request) = act(from.gomId, done = { request = null }) { api.withdraw(from.gomId) }

    /** Sends a request to the Gom ID typed; nothing for an empty one (CON-7). */
    fun ask() {
        val typed = friendId.text.toString().trim()
        if (typed.removePrefix("@").isEmpty() || !underWay.add("ask")) return
        error = null
        status = null
        scope.launch {
            val answer = withContext(Dispatchers.IO) { api.ask(typed) }
            underWay.remove("ask")
            when (answer) {
                is Asked.Done -> {
                    statusFor = typed.removePrefix("@").lowercase()
                    status = answer
                    friendId.clearText()
                    changed()
                }
                is Asked.Refused -> error = answer.failure
            }
        }
    }

    /** The one-to-one chat with a friend: made if need be, then [then] shows it. */
    fun message(gomId: String, then: suspend (String) -> Unit) {
        if (!underWay.add("message")) return
        error = null
        scope.launch {
            val (id, refused) = withContext(Dispatchers.IO) { api.openDirect(gomId) }
            underWay.remove("message")
            if (id == null) error = refused else {
                then(id)
                card = null
                notice = null
            }
        }
    }
}

@Composable
fun rememberContacts(gom: Gom): ContactsHolder {
    val scope = rememberCoroutineScope()
    val friendRows = rememberLazyListState()
    val groupRows = rememberLazyListState()
    val search = rememberTextFieldState()
    val friendId = rememberTextFieldState()
    val page = rememberSaveable { mutableStateOf(ContactsPages.LIST) }
    val groups = rememberSaveable { mutableStateOf(false) }
    return remember(gom) { ContactsHolder(ContactsApi(gom.http), scope, friendRows, groupRows, search, friendId, page, groups) }
}
