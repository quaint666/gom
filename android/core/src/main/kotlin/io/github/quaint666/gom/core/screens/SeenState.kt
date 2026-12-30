package io.github.quaint666.gom.core.screens

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.snapshotFlow
import io.github.quaint666.gom.core.Gom

/** What [name] showed last, or [first] where the page already holds it; whatever it is given next is kept (UX-38). */
@Composable
internal fun <T : Any> rememberSeen(gom: Gom, name: String, first: T? = null): MutableState<T?> {
    @Suppress("UNCHECKED_CAST")
    val state = remember(gom, name) { mutableStateOf(first ?: gom.seen.pages[name] as T?) }
    KeepSeen(gom, name) { state.value }
    return state
}

/** Keeps what [value] reads, each time it changes. */
@Composable
internal fun KeepSeen(gom: Gom, name: String, value: () -> Any?) {
    LaunchedEffect(gom, name) { snapshotFlow(value).collect { if (it != null) gom.seen.pages[name] = it } }
}
