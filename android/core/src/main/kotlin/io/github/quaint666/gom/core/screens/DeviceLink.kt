package io.github.quaint666.gom.core.screens

import android.content.Intent
import android.net.Uri
import android.provider.Settings
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.widthIn
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.google.zxing.BarcodeFormat
import com.google.zxing.EncodeHintType
import com.google.zxing.qrcode.QRCodeWriter
import com.google.zxing.qrcode.decoder.ErrorCorrectionLevel
import io.github.quaint666.gom.core.Failure
import io.github.quaint666.gom.core.e2e.LinkAsked
import io.github.quaint666.gom.core.e2e.KeyDone
import io.github.quaint666.gom.core.e2e.KeyFlows
import io.github.quaint666.gom.core.e2e.LinkWait
import io.github.quaint666.gom.core.e2e.Offer
import io.github.quaint666.gom.core.e2e.Received
import io.github.quaint666.gom.core.e2e.Scanned
import io.github.quaint666.gom.core.e2e.isShownCode
import io.github.quaint666.gom.shared.Lists
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * The camera looking for a code: it calls `found` with each QR code it reads, or `failed` when there is no camera or it is
 * refused. A test gives its own in its place.
 */
val LocalScanner = staticCompositionLocalOf<@Composable (found: (String) -> Unit, failed: () -> Unit) -> Unit> {
    { found, failed -> CameraScanner(found, failed) }
}

/** A code's squares, black on white in every look (E2E-118), with the quiet border a reader needs. */
@Composable
private fun QrPicture(code: String, said: String) {
    val cells = remember(code) {
        QRCodeWriter().encode(code, BarcodeFormat.QR_CODE, 0, 0,
            mapOf(EncodeHintType.ERROR_CORRECTION to ErrorCorrectionLevel.M, EncodeHintType.MARGIN to 4))
    }
    Canvas(Modifier.widthIn(max = 320.dp).fillMaxWidth().aspectRatio(1f).background(Color.White).semantics { contentDescription = said }) {
        val cell = size.width / cells.width
        for (y in 0 until cells.height) for (x in 0 until cells.width) {
            // A hair wider than its place, so that no line shows between two neighbours.
            if (cells.get(x, y)) drawRect(Color.Black, Offset(x * cell, y * cell), Size(cell + 0.5f, cell + 0.5f))
        }
    }
}

/** The new phone's side: it shows a code, waits, and once given the keys calls [done] (E2E-28). */
@Composable
internal fun ShowCodeContent(flows: KeyFlows, userId: String, done: () -> Unit) {
    val words = LocalWords.current
    var round by remember { mutableIntStateOf(0) }
    var waiting by remember(round) { mutableStateOf<LinkWait?>(null) }
    /** Why there is no code to scan any more; null while there is one, or one on its way. */
    var over by remember(round) { mutableStateOf<String?>(null) }
    var failure by remember(round) { mutableStateOf<Failure?>(null) }
    LaunchedEffect(round) {
        val asked = withKeys(null) { flows.openLink() }
        if (asked == null) {
            failure = flows.lastFailure
            over = words.link.expired
            return@LaunchedEffect
        }
        waiting = asked
        // The server says so too; this ends it where the server cannot be reached.
        var left = asked.seconds * 1000
        while (left > 0) {
            delay(Lists.LINK_POLL_MS)
            left -= Lists.LINK_POLL_MS
            when (val answer = withKeys(Received.Failed(Failure("unknown"))) { flows.take(userId, asked) }) {
                Received.Done -> {
                    done()
                    return@LaunchedEffect
                }
                Received.Gone -> break
                Received.Mismatch -> {
                    over = words.link.mismatch
                    return@LaunchedEffect
                }
                Received.Waiting -> failure = null
                is Received.Failed -> failure = answer.failure
            }
        }
        over = words.link.expired
    }
    Title(words.link.showTitle)
    Lead(words.link.showNote)
    ErrorBox(failure?.let { words.sayKeys(it) })
    val ended = over
    val shown = waiting
    when {
        ended != null -> {
            ErrorBox(ended)
            Button(words.link.again) { round++ }
        }
        shown != null -> {
            StayLit()
            QrPicture(shown.code, words.link.codeLabel)
            Hint(words.link.waiting, centred = true)
        }
        else -> Hint(words.common.loading, centred = true)
    }
}

/** Refused for good, Android asks for the camera no more: only its settings can allow it (E2E-117). */
@Composable
private fun CameraSettingsButton() {
    val context = LocalContext.current
    Button(LocalWords.current.app.phoneSettings, secondary = true) {
        context.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", context.packageName, null)))
    }
}

private sealed interface Asking {
    data object Scanning : Asking
    data object Sending : Asking
    class Waiting(val waiting: LinkWait) : Asking
    class Ended(val said: String? = null, val camera: Boolean = false) : Asking
}

/**
 * A phone without keys scans the code a computer shows, asks for them, and once given them calls [done] (E2E-123). The camera is
 * on only while looking (E2E-21).
 */
@Composable
internal fun ScanForKeysContent(flows: KeyFlows, userId: String, done: () -> Unit, back: () -> Unit) {
    val words = LocalWords.current
    val scope = rememberCoroutineScope()
    val scanner = LocalScanner.current
    var asking by remember { mutableStateOf<Asking>(Asking.Scanning) }
    var failure by remember { mutableStateOf<Failure?>(null) }

    val now = asking
    if (now is Asking.Waiting) LaunchedEffect(now) {
        // Until the server says the request is gone, which it does after its 2 minutes.
        while (true) {
            delay(Lists.LINK_POLL_MS)
            when (val answer = withKeys(Received.Failed(Failure("unknown"))) { flows.take(userId, now.waiting) }) {
                Received.Done -> {
                    done()
                    return@LaunchedEffect
                }
                Received.Gone -> {
                    asking = Asking.Ended(words.link.expired)
                    return@LaunchedEffect
                }
                Received.Mismatch -> {
                    asking = Asking.Ended(words.link.mismatch)
                    return@LaunchedEffect
                }
                Received.Waiting -> failure = null
                is Received.Failed -> failure = answer.failure
            }
        }
    }

    ErrorBox(failure?.let { words.sayKeys(it) })
    when (now) {
        Asking.Scanning -> {
            scanner({ code ->
                // The camera reads on until the screen has changed: the first such code only.
                if (asking == Asking.Scanning && isShownCode(code)) {
                    asking = Asking.Sending
                    scope.launch {
                        asking = when (val asked = withKeys(LinkAsked.Failed(Failure("unknown"))) { flows.ask(userId, code) }) {
                            is LinkAsked.Sent -> Asking.Waiting(asked.waiting)
                            LinkAsked.Gone -> Asking.Ended(words.errors.linkGone)
                            LinkAsked.Other -> Asking.Scanning
                            is LinkAsked.Failed -> Asking.Ended(words.sayKeys(asked.failure))
                        }
                    }
                }
            }, { asking = Asking.Ended(words.link.noCameraNew, camera = true) })
            Hint(words.link.aim)
        }
        Asking.Sending -> Hint(words.common.loading, centred = true)
        is Asking.Waiting -> Hint(words.link.confirmThere, centred = true)
        is Asking.Ended -> {
            now.said?.let { ErrorBox(it) }
            if (now.camera) CameraSettingsButton()
            Button(words.link.scanAgain) {
                failure = null
                asking = Asking.Scanning
            }
        }
    }
    Button(words.common.back, secondary = true, act = back)
}

private sealed interface Linking {
    class Idle(val said: String? = null, val wrong: Boolean = false, val camera: Boolean = false) : Linking
    data object Scanning : Linking
    class Confirm(val offer: Offer) : Linking
}

/**
 * The side with the keys: scan the new device's code and, once confirmed, send it the keys (E2E-21). The only way to the camera
 * is the button here, and it is off again once a code is read or the person leaves.
 */
@Composable
internal fun LinkDeviceCard(flows: KeyFlows, userId: String) {
    val words = LocalWords.current
    val scope = rememberCoroutineScope()
    val scanner = LocalScanner.current
    var linking by remember { mutableStateOf<Linking>(Linking.Idle()) }
    var busy by remember { mutableStateOf(false) }

    SectionTitle(words.link.add)
    when (val now = linking) {
        is Linking.Idle -> {
            Hint(words.link.addNote)
            now.said?.let { if (now.wrong) ErrorBox(it) else Hint(it) }
            if (now.camera) CameraSettingsButton()
            Button(words.link.scan, secondary = true) { linking = Linking.Scanning }
        }
        Linking.Scanning -> {
            scanner({ code ->
                if (!busy) {
                    busy = true
                    scope.launch {
                        val scanned = withKeys(Scanned.Failed(Failure("unknown"))) { flows.scanned(code) }
                        if (linking == Linking.Scanning) {
                            if (scanned is Scanned.Found) linking = Linking.Confirm(scanned.offer)
                            if (scanned is Scanned.Failed) linking = Linking.Idle(words.sayKeys(scanned.failure), wrong = true)
                        }
                        busy = false
                    }
                }
            }, { linking = Linking.Idle(words.link.noCamera, wrong = true, camera = true) })
            Hint(words.link.aim)
            Button(words.common.cancel, secondary = true) { linking = Linking.Idle() }
        }
        is Linking.Confirm -> {
            SectionTitle(words.link.confirmTitle(now.offer.device))
            ErrorBox(words.link.warning)
            Button(words.link.send, enabled = !busy) {
                busy = true
                scope.launch {
                    linking = when (val done = withKeys(KeyDone.Failed(Failure("unknown"))) { flows.give(userId, now.offer) }) {
                        KeyDone.Done -> Linking.Idle(words.link.sent(now.offer.device))
                        is KeyDone.Failed -> Linking.Idle(words.sayKeys(done.failure), wrong = true)
                        else -> Linking.Idle(words.errors.other, wrong = true)
                    }
                    busy = false
                }
            }
            Button(words.common.cancel, secondary = true, enabled = !busy) { linking = Linking.Idle() }
        }
    }
}
