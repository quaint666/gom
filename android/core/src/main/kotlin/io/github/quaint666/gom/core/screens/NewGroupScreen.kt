package io.github.quaint666.gom.core.screens

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.text.input.KeyboardType
import io.github.quaint666.gom.core.Doors
import io.github.quaint666.gom.core.Failure
import io.github.quaint666.gom.core.Gom
import io.github.quaint666.gom.core.chats.Person
import io.github.quaint666.gom.core.groups.GroupsApi
import io.github.quaint666.gom.core.number
import io.github.quaint666.gom.core.text
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/**
 * Making a group (GRP-1, GRP-18): a name and some of your friends. [with] is the Gom ID of the friend you came from, ticked already,
 * or empty. [reload] fetches the chat list again (it blocks), [made] opens the new group.
 */
@Composable
fun NewGroupScreen(gom: Gom, with: String, reload: () -> Unit, back: () -> Unit, made: (String) -> Unit) {
    val words = LocalWords.current
    val api = remember(gom) { GroupsApi(gom.http) }
    val limits = remember(gom) { gom.client.kept()?.limits.orEmpty() }
    val name = rememberTextFieldState()
    val search = rememberTextFieldState()
    var picked by rememberSaveable { mutableStateOf(if (with.isEmpty()) emptyList() else listOf(with)) }
    var friends by remember { mutableStateOf<List<Person>?>(null) }
    var failed by remember { mutableStateOf(false) }
    var tries by remember { mutableIntStateOf(0) }
    val sending = rememberSending()
    BackHandler { if (!sending.busy) back() }
    LaunchedEffect(tries) {
        failed = false
        val got = withContext(Dispatchers.IO) { api.friends() }
        if (got == null) failed = true
        else {
            friends = got
            // Only a friend can be added: anyone else named by the way here is not ticked.
            picked = picked.filter { id -> got.any { it.gomId == id } }
        }
    }
    Box(Modifier.safeDrawingPadding()) {
        BackPage(words.newGroup.title, back) {
            ErrorBox(sending.failure?.let { words.sayGroup(it, limits) } ?: words.errors.network.takeIf { failed })
            if (failed) Button(words.common.retry) { tries++ }
            val all = friends
            if (all == null) {
                if (!failed) Hint(words.common.loading)
            } else if (all.isEmpty()) {
                Lead(words.newGroup.noFriends)
            } else {
                val most = limits.number("nameChars")
                Field(words.group.name, name, ContentType.PersonFullName, KeyboardType.Text, most = most.takeIf { it > 0 })
                SectionTitle(words.newGroup.pickMembers + if (picked.isEmpty()) "" else " · ${picked.size}")
                PickPeople(all, gom.pictures, search, picked, { picked = it }, most)
                Button(words.newGroup.create, enabled = !sending.busy) {
                    val title = name.text.toString().trim()
                    if (title.isEmpty()) sending.failure = Failure("invalid_title")
                    else if (picked.isEmpty()) sending.failure = Failure("no_members")
                    else {
                        val members = picked
                        sending.send({ api.create(title, members).also { if (it is Doors.Answered.Ok) reload() } }) { answer ->
                            answer.body.text("id")?.let(made)
                        }
                    }
                }
            }
        }
    }
}
