package io.github.quaint666.gom.core.screens

import android.net.ConnectivityManager
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.LifecycleStartEffect
import io.github.quaint666.gom.core.RETRY_STEPS
import io.github.quaint666.gom.core.live.watchNetwork
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

private val NO_NETWORK = arrayOf("M2 8.8a15 15 0 0 1 20 0", "M5 12.5a10 10 0 0 1 14 0", "M8.5 16a5 5 0 0 1 7 0", "M12 19.5h.01", "M3 3l18 18")
private val NO_ANSWER = arrayOf("M4 4h16v7H4z", "M4 13h16v7H4z", "M8 7.5h.01M8 16.5h.01")

/**
 * Gom cannot be reached and the phone has nothing kept to show (PLT-17): no network, or a network with no answer. [retry] is run by
 * itself after [RETRY_STEPS], at once on a tap or when a network returns, and never while the app is not in front.
 */
@Composable
internal fun CannotReachScreen(retry: suspend () -> Unit, foot: @Composable () -> Unit = {}) {
    val words = LocalWords.current
    val look = LocalLook.current
    val context = LocalContext.current.applicationContext
    val connectivity = remember(context) { context.getSystemService(ConnectivityManager::class.java) }
    var network by remember { mutableStateOf(connectivity.activeNetwork != null) }
    // Seconds to the next try; null while one is under way.
    var left by remember { mutableStateOf<Int?>(null) }
    var step by remember { mutableIntStateOf(0) }
    var again by remember { mutableIntStateOf(0) }
    var atOnce by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val ask by rememberUpdatedState(retry)

    fun tryNow() {
        atOnce = true
        again++
    }
    LifecycleResumeEffect(again) {
        val tries = scope.launch {
            var now = atOnce
            atOnce = false
            while (true) {
                if (!now) {
                    val wait = RETRY_STEPS[step.coerceAtMost(RETRY_STEPS.lastIndex)]
                    step++
                    for (second in wait downTo 1) {
                        left = second
                        delay(1_000)
                    }
                }
                now = false
                left = null
                ask()
                network = connectivity.activeNetwork != null
            }
        }
        onPauseOrDispose { tries.cancel() }
    }
    // Back in front, it starts again from the first wait: the phone may be somewhere else now.
    LifecycleEventEffect(Lifecycle.Event.ON_PAUSE) { step = 0 }
    LifecycleStartEffect(context) {
        val watch = watchNetwork(context) { tryNow() }
        onStopOrDispose { watch.close() }
    }

    Door(centred = true, foot = { foot() }) {
        Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
            Box(Modifier.size(72.dp).clip(CircleShape).background(look.colour(look.pair.tint)), contentAlignment = Alignment.Center) {
                Icon(look.colour(look.pair.tintText), *(if (network) NO_ANSWER else NO_NETWORK), size = 34.dp)
            }
        }
        Title(if (network) words.app.offlineServerTitle else words.app.offlineNetworkTitle)
        Lead(if (network) words.app.offlineServerText else words.app.offlineNetworkText, centred = true)
        Button(words.common.retry) {
            step = 0
            tryNow()
        }
        Hint(left?.let(words.app::offlineRetryIn) ?: words.app.offlineTrying, centred = true)
    }
}
