package io.github.quaint666.gom.core

import android.content.Intent
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.net.toUri
import io.github.quaint666.gom.shared.Colours
import io.github.quaint666.gom.shared.EnWords
import io.github.quaint666.gom.shared.Lists
import io.github.quaint666.gom.shared.Tone
import io.github.quaint666.gom.shared.ViWords
import io.github.quaint666.gom.shared.Words
import java.util.Locale
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** The account's language; with none known, English for a phone set to English, else Vietnamese (ACC-14). */
fun wordsFor(language: String?, phone: Locale): Words = when (language) {
    "en" -> EnWords
    "vi" -> ViWords
    else -> if (phone.language == "en") EnWords else ViWords
}

/** The app's page on Google Play, where the new release is. */
fun playStore(appId: String): Intent = Intent(Intent.ACTION_VIEW, "https://play.google.com/store/apps/details?id=$appId".toUri())

/** [content], or [update] in its place when this app is too old: nothing closes it (PLT-38). */
@Composable
fun UpdateGate(tooOld: Boolean, update: @Composable () -> Unit, content: @Composable () -> Unit) {
    if (tooOld) update() else content()
}

/**
 * The update screen (PLT-38): why, the way to update and the way to sign out, in the account's words and colour pair, light or
 * dark as the phone is. [signOut] is run off the main thread; [onSignedOut] follows one the server took.
 */
@Composable
fun UpdateScreen(words: Words, palette: String?, signOut: () -> SignOut.Result, onSignedOut: () -> Unit, onUpdate: () -> Unit) {
    val dark = isSystemInDarkTheme()
    // A pair that is not there any more is Ngọc, the first (SET-4).
    val pair = Colours.pairs[palette] ?: Colours.pairs.getValue(Lists.palettes.first())
    // Pure black and the dark depth are choices of this device that the native app does not have yet.
    fun colour(tone: Tone) = Color(tone.colour(dark, pureBlack = false, lift = Lists.LIFT_DEFAULT))
    val scope = rememberCoroutineScope()
    var busy by remember { mutableStateOf(false) }
    var failure by remember { mutableStateOf<String?>(null) }

    Box(Modifier.fillMaxSize().background(colour(pair.bg)), contentAlignment = Alignment.Center) {
        Column(
            Modifier.safeDrawingPadding().verticalScroll(rememberScrollState()).widthIn(max = 420.dp).padding(24.dp),
            horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            Box(Modifier.size(72.dp).clip(CircleShape).background(colour(pair.tint)), contentAlignment = Alignment.Center) {
                Download(colour(pair.tintText))
            }
            BasicText(words.appUpdate.title, style = TextStyle(color = colour(pair.text), fontSize = 24.sp, fontWeight = FontWeight.Bold, textAlign = TextAlign.Center))
            BasicText(words.appUpdate.note, style = TextStyle(color = colour(pair.muted), fontSize = 15.sp, textAlign = TextAlign.Center))
            failure?.let { BasicText(it, style = TextStyle(color = colour(Colours.errText), fontSize = 15.sp, textAlign = TextAlign.Center)) }
            Spacer(Modifier.height(4.dp))
            Action(words.appUpdate.update, colour(pair.btn), colour(Colours.onBtn), colour(pair.btn), enabled = true, onUpdate)
            Action(words.common.signOut, colour(pair.surface), colour(pair.text), colour(pair.border), enabled = !busy) {
                busy = true
                failure = null
                scope.launch {
                    val result = withContext(Dispatchers.IO) { signOut() }
                    busy = false
                    when (result) {
                        SignOut.Result.DONE -> onSignedOut()
                        SignOut.Result.NO_CONNECTION -> failure = words.errors.network
                        SignOut.Result.SERVER -> failure = words.errors.server
                        SignOut.Result.OTHER -> failure = words.errors.other
                    }
                }
            }
        }
    }
}

/** A button as the pages draw one (`.btn`): 48 high, the width of the column. */
@Composable
private fun Action(label: String, fill: Color, text: Color, edge: Color, enabled: Boolean, act: () -> Unit) {
    val shape = RoundedCornerShape(8.dp)
    Box(
        Modifier.fillMaxWidth().heightIn(min = 48.dp).alpha(if (enabled) 1f else 0.6f).clip(shape).background(fill).border(1.dp, edge, shape)
            .clickable(enabled = enabled, role = Role.Button, onClick = act).padding(horizontal = 16.dp),
        contentAlignment = Alignment.Center,
    ) { BasicText(label, style = TextStyle(color = text, fontSize = 16.sp, fontWeight = FontWeight.SemiBold)) }
}

/** The pages' download icon (`view/icons.tsx`), 24-unit strokes. */
@Composable
private fun Download(tint: Color) {
    val paths = remember { listOf("M12 4v11", "M7.5 11l4.5 4.5 4.5-4.5", "M5 20h14").map { PathParser().parsePathString(it).toPath() } }
    Canvas(Modifier.size(34.dp)) {
        scale(size.minDimension / 24f, pivot = Offset.Zero) {
            for (path in paths) drawPath(path, tint, style = Stroke(width = 1.8f, cap = StrokeCap.Round, join = StrokeJoin.Round))
        }
    }
}
