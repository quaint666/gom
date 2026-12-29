package io.github.quaint666.gom.core.screens

import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.input.InputTransformation
import androidx.compose.foundation.text.input.TextFieldDecorator
import androidx.compose.foundation.text.input.TextFieldLineLimits
import androidx.compose.foundation.text.input.maxLengthTrim
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import io.github.quaint666.gom.core.Failure
import io.github.quaint666.gom.core.GomHttp
import io.github.quaint666.gom.core.chats.listTime
import io.github.quaint666.gom.core.items
import io.github.quaint666.gom.core.say
import io.github.quaint666.gom.core.thread.ThreadMessage
import io.github.quaint666.gom.core.thread.markedExcerpt
import io.github.quaint666.gom.core.thread.searchOpened
import io.github.quaint666.gom.core.number
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import kotlinx.coroutines.job
import java.time.ZoneId
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import org.json.JSONException
import org.json.JSONObject

/** How long typing must pause before a search is sent, and the fewest characters that search as you type (MSG-27). */
private const val WAIT_MS = 300L
private const val AS_TYPED = 2

/** Where a chat's words are searched. */
sealed interface SearchIn {
    data object Server : SearchIn

    /** An encrypted chat: its words are opened and matched on this phone (E2E-8). */
    class Device(val words: (ThreadMessage) -> String?) : SearchIn

    class Nowhere(val why: Failure) : SearchIn
}

/**
 * What one search said: the [messages] found for [query], or why there are none to show. A search on the phone ([device]) says
 * how far back it has [reached], and whether it is still [looking].
 */
private class Answered(val query: String, val messages: List<ThreadMessage>, val failure: Failure? = null,
    val device: Boolean = false, val reached: Long? = null, val looking: Boolean = false)

/**
 * Looking for words in the conversation [chat] (`chat/search.tsx`, MSG-17, 27): a field over the messages and what was found,
 * newest first. [where] is asked, off the main thread, before each search; [go] shows one in the thread.
 */
@Composable
fun SearchPanel(http: GomHttp, chat: String, me: String, now: Long, limits: Map<String, Any>, most: Int, where: () -> SearchIn,
    close: () -> Unit, go: (String) -> Unit) {
    val words = LocalWords.current
    val look = LocalLook.current
    val typed = rememberTextFieldState()
    // What Enter was last pressed on: that searches at once, and even one character.
    var entered by remember { mutableStateOf<String?>(null) }
    var answered by remember { mutableStateOf<Answered?>(null) }
    val query = typed.text.toString().trim()
    BackHandler(onBack = close)
    // A newer question cancels the older one, so that its answer is never put in the newer one's place.
    LaunchedEffect(query, entered) {
        if (query.isEmpty()) {
            answered = null
            return@LaunchedEffect
        }
        if (entered != query) {
            if (query.codePointCount(0, query.length) < AS_TYPED) return@LaunchedEffect
            delay(WAIT_MS)
        }
        withContext<Unit>(Dispatchers.IO) {
            when (val searched = where()) {
                SearchIn.Server -> answered = ask(http, chat, query)
                is SearchIn.Nowhere -> answered = Answered(query, emptyList(), searched.why)
                is SearchIn.Device -> {
                    // Closing the search, or a newer question, ends this one (E2E-61).
                    val job = coroutineContext.job
                    var sofar = Answered(query, emptyList(), device = true, looking = true)
                    val failure = searchOpened({ http.get(it) }, chat, query, limits.number("searchResults"), searched.words,
                        wanted = { job.isActive }) {
                        sofar = Answered(query, it.messages, device = true, reached = it.reached, looking = true)
                        if (job.isActive) answered = sofar
                    }
                    if (job.isActive) answered = Answered(query, sofar.messages, failure, device = true, reached = sofar.reached)
                }
            }
        }
    }
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { focus.requestFocus() }

    // It takes the touches, so that none reaches the messages under it.
    val cover = if (answered == null) Modifier.fillMaxWidth() else Modifier.fillMaxSize().background(look.colour(look.pair.bg))
    Column(cover.pointerInput(Unit) {}) {
        val shape = RoundedCornerShape(8.dp)
        BasicTextField(
            typed,
            Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp).focusRequester(focus)
                .semantics { contentDescription = words.chat.searchWords },
            textStyle = style(look.pair.text, 16),
            lineLimits = TextFieldLineLimits.SingleLine,
            cursorBrush = SolidColor(look.colour(look.pair.text)),
            inputTransformation = if (most > 0) InputTransformation.maxLengthTrim(most) else null,
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
            onKeyboardAction = { entered = query },
            decorator = TextFieldDecorator { input ->
                Row(
                    Modifier.fillMaxWidth().heightIn(min = 48.dp).clip(shape).background(look.colour(look.pair.surface))
                        .border(1.dp, look.colour(look.pair.border), shape).padding(start = 12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Box(Modifier.weight(1f)) {
                        if (typed.text.isEmpty()) BasicText(words.chat.searchMessages, style = style(look.pair.muted, 16))
                        input()
                    }
                    Box(
                        Modifier.size(48.dp).clip(CircleShape).clickable(role = Role.Button, onClick = close)
                            .semantics { contentDescription = words.chat.closeSearch },
                        contentAlignment = Alignment.Center,
                    ) { Icon(look.colour(look.pair.muted), *CLOSE_ICON, size = 18.dp) }
                }
            },
        )
        val shown = answered ?: return@Column
        Column(Modifier.padding(horizontal = 12.dp)) {
            ErrorBox(shown.failure?.let { words.say(it, limits) })
            if (shown.device && shown.failure == null) {
                val back = shown.reached?.let { listTime(it, now, ZoneId.systemDefault(), words) }
                Box(Modifier.semantics { liveRegion = LiveRegionMode.Polite }) {
                    Hint(when {
                        back == null && !shown.looking -> words.chat.searchedAll
                        back == null -> words.common.loading
                        shown.looking -> words.chat.searching(back)
                        else -> words.chat.searchedTo(back)
                    }, centred = true)
                }
            }
            if (shown.failure == null && shown.messages.isEmpty() && !shown.looking) Hint(words.chat.noMessagesFound, centred = true)
        }
        LazyColumn(Modifier.fillMaxSize()) {
            items(shown.messages, key = { it.id }) { message ->
                Column(
                    Modifier.fillMaxWidth().clickable(role = Role.Button) { go(message.id) }.heightIn(min = 56.dp)
                        .padding(horizontal = 16.dp, vertical = 8.dp).semantics(mergeDescendants = true) {},
                    verticalArrangement = Arrangement.spacedBy(2.dp),
                ) {
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        BasicText(if (message.senderId == me) words.common.you else message.senderName, Modifier.weight(1f),
                            style = style(look.pair.text, 15, FontWeight.SemiBold), maxLines = 1)
                        BasicText(listTime(message.createdAt, now, ZoneId.systemDefault(), words), style = style(look.pair.muted, 13))
                    }
                    BasicText(buildAnnotatedString {
                        for (run in markedExcerpt(message.body, shown.query)) {
                            if (run.hit) withStyle(SpanStyle(fontWeight = FontWeight.Bold)) { append(run.text) } else append(run.text)
                        }
                    }, style = style(look.pair.text, 14))
                }
            }
        }
    }
}

private fun ask(http: GomHttp, chat: String, query: String): Answered {
    val id = chat.filter { it.isLetterOrDigit() || it == '-' }
    val answer = http.get("/api/conversations/$id/search?q=${Uri.encode(query)}")
    val results = if (!answer.ok) null else try {
        JSONObject(answer.body).optJSONArray("results")?.items()?.filterIsInstance<JSONObject>()?.mapNotNull(ThreadMessage::of)
    } catch (_: JSONException) {
        null
    }
    return if (results == null) Answered(query, emptyList(), Failure.of(answer)) else Answered(query, results)
}
