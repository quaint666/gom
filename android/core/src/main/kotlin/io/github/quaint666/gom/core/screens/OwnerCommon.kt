package io.github.quaint666.gom.core.screens

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import io.github.quaint666.gom.core.Failure
import io.github.quaint666.gom.core.owner.Read
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** A list the server is asked for when its screen opens, and again by [again]. Held in memory alone. */
@Stable
internal class Listed<T>(private val scope: CoroutineScope, private val ask: () -> Read<T>, had: T?, private val keep: (T) -> Unit) {
    var value by mutableStateOf(had)
        private set
    var failure by mutableStateOf<Failure?>(null)
        private set

    fun again() {
        scope.launch { load() }
    }

    suspend fun load() {
        when (val read = withContext(Dispatchers.IO) { ask() }) {
            is Read.Got -> {
                value = read.value
                keep(read.value)
                failure = null
            }
            is Read.Refused -> failure = read.failure
        }
    }
}

/** [kept] holds what each list read last, under its [key], for as long as the app has it. */
@Composable
internal fun <T> listed(kept: MutableMap<String, Any>, key: String, ask: () -> Read<T>): Listed<T> {
    val scope = rememberCoroutineScope()
    val list = remember(kept, key) {
        @Suppress("UNCHECKED_CAST")
        Listed(scope, ask, kept[key] as T?) { kept[key] = it as Any }
    }
    LaunchedEffect(list) { list.load() }
    return list
}

/** One act of the owner at a time (UX-2); [failure] is why the last was not done. */
@Stable
internal class Acting(private val scope: CoroutineScope) {
    var busy by mutableStateOf(false)
        private set
    var failure by mutableStateOf<Failure?>(null)
        private set

    /** [call] answers null when done; [then] follows either way. */
    fun act(call: () -> Failure?, then: () -> Unit) {
        if (busy) return
        busy = true
        failure = null
        scope.launch {
            failure = withContext(Dispatchers.IO) { call() }
            busy = false
            then()
        }
    }

    /** [call] answers something, which [take] is given. */
    fun <T> ask(call: () -> Read<T>, take: (T) -> Unit) {
        if (busy) return
        busy = true
        failure = null
        scope.launch {
            val read = withContext(Dispatchers.IO) { call() }
            busy = false
            when (read) {
                is Read.Got -> take(read.value)
                is Read.Refused -> failure = read.failure
            }
        }
    }
}

@Composable
internal fun rememberActing(): Acting {
    val scope = rememberCoroutineScope()
    return remember { Acting(scope) }
}

/** Asks in a sheet before something that is not easily undone. */
@Composable
internal fun Asked(question: String, note: String, yes: String, no: String, close: () -> Unit, confirmed: () -> Unit) {
    Sheet(question, close) { Question(question, note.ifEmpty { null }, yes, no, close, confirmed) }
}

/** What stands in a list's place until it is here: that it is on its way, or a way to ask again. */
@Composable
internal fun Waiting(list: Listed<*>) {
    val words = LocalWords.current
    if (list.failure == null) Hint(words.common.loading) else Button(words.common.retry) { list.again() }
}

/**
 * A link just made, shown this once with [note] and a way to copy it. Whoever holds it can use it, so it is copied as a
 * secret.
 */
@Composable
internal fun LinkOnce(url: String, note: String) {
    val words = LocalWords.current
    val look = LocalLook.current
    val context = LocalContext.current
    var copied by remember(url) { mutableStateOf(false) }
    OwnerCard {
        Hint(words.owner.linkOnce)
        androidx.compose.foundation.text.selection.SelectionContainer {
            androidx.compose.foundation.text.BasicText(url, style = style(look.pair.text, 16))
        }
        Hint(note)
        Button(words.friends.copyLink, secondary = true) {
            copySecret(context, url)
            copied = true
        }
        if (copied) Hint(words.friends.copied)
    }
}
