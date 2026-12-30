package io.github.quaint666.gom.core.screens

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import io.github.quaint666.gom.core.ClientAddress
import io.github.quaint666.gom.core.ClientFacts
import io.github.quaint666.gom.core.Doors
import io.github.quaint666.gom.core.Failure
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** One request at a time: whether it is under way, and what was wrong with the last. */
class Sending(private val scope: CoroutineScope) {
    var busy by mutableStateOf(false)
        private set
    var failure by mutableStateOf<Failure?>(null)

    /**
     * Runs [request] off the main thread, unless one is under way (UX-2). After [then] the button stays off, as the screen goes
     * (UX-1), unless [then] says to [stay].
     */
    fun send(request: () -> Doors.Answered, stay: Boolean = false, refused: (Failure) -> Boolean = { false }, then: (Doors.Answered.Ok) -> Unit) {
        if (busy) return
        busy = true
        failure = null
        scope.launch {
            when (val answer = withContext(Dispatchers.IO) { request() }) {
                is Doors.Answered.Ok -> {
                    then(answer)
                    if (stay) busy = false
                }
                is Doors.Answered.Refused -> {
                    if (!refused(answer.failure)) failure = answer.failure
                    busy = false
                }
            }
        }
    }
}

@Composable
fun rememberSending(): Sending {
    val scope = rememberCoroutineScope()
    val sending = remember { Sending(scope) }
    // While the bar says there is no connection, the red box stays quiet: what was pressed and not done is told of here (UX-40).
    val bar = LocalBarShown.current
    val tell = LocalNotice.current
    val said = LocalWords.current.errors.notDone
    LaunchedEffect(sending.failure) { if (bar && sending.failure?.code == "network") tell(said) }
    return sending
}

/** The server's answer about its limits and terms; [facts] is null when it gave none and none is kept. */
data class Asked(val facts: ClientFacts?)

/** Asks for them, and again when [again] changes; null until there is an answer or none will come. */
@Composable
fun asked(client: ClientAddress, again: Any = Unit): Asked? {
    val asked by produceState<Asked?>(null, client, again) {
        value = null
        value = withContext(Dispatchers.IO) { Asked(client.read()) }
    }
    return asked
}

/** Nothing to show the form with: said in words, with a way to ask again (UX-17). */
@Composable
fun Unanswered(retry: () -> Unit, foot: @Composable () -> Unit = {}) {
    val words = LocalWords.current
    Door(centred = true, foot = { foot() }) {
        ErrorBox(words.errors.network)
        Button(words.common.retry, act = retry)
    }
}
