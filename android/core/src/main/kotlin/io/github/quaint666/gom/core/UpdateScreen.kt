package io.github.quaint666.gom.core

import android.content.Intent
import androidx.compose.foundation.LocalIndication
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.core.net.toUri
import io.github.quaint666.gom.shared.Press
import io.github.quaint666.gom.core.screens.Button
import io.github.quaint666.gom.core.screens.Icon
import io.github.quaint666.gom.core.screens.LocalLook
import io.github.quaint666.gom.core.screens.lookFor
import io.github.quaint666.gom.core.screens.style
import io.github.quaint666.gom.shared.Colours
import io.github.quaint666.gom.shared.EnWords
import io.github.quaint666.gom.shared.ViWords
import io.github.quaint666.gom.shared.Words
import java.util.Locale
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** "vi" or "en": the account's language; with none known, English for a phone set to English, else Vietnamese (ACC-14). */
fun languageFor(language: String?, phone: Locale): String = when {
    language == "en" || language == "vi" -> language
    phone.language == "en" -> "en"
    else -> "vi"
}

fun wordsFor(language: String?, phone: Locale): Words = if (languageFor(language, phone) == "en") EnWords else ViWords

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
    val look = lookFor(palette)
    val pair = look.pair
    val scope = rememberCoroutineScope()
    var busy by remember { mutableStateOf(false) }
    var failure by remember { mutableStateOf<String?>(null) }

    CompositionLocalProvider(LocalLook provides look, LocalIndication provides Press(look.colour(pair.text))) {
        Box(Modifier.fillMaxSize().background(look.colour(pair.bg)), contentAlignment = Alignment.Center) {
            Column(
                Modifier.safeDrawingPadding().verticalScroll(rememberScrollState()).widthIn(max = 420.dp).padding(24.dp),
                horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(16.dp),
            ) {
                Box(Modifier.size(72.dp).clip(CircleShape).background(look.colour(pair.tint)), contentAlignment = Alignment.Center) {
                    // The pages' download icon (`view/icons.tsx`).
                    Icon(look.colour(pair.tintText), "M12 4v11", "M7.5 11l4.5 4.5 4.5-4.5", "M5 20h14", size = 34.dp)
                }
                BasicText(words.appUpdate.title, style = style(pair.text, 24, FontWeight.Bold, TextAlign.Center))
                BasicText(words.appUpdate.note, style = style(pair.muted, 15, align = TextAlign.Center))
                failure?.let { BasicText(it, style = style(Colours.errText, 15)) }
                Spacer(Modifier.height(4.dp))
                Button(words.appUpdate.update, act = onUpdate)
                Button(words.common.signOut, secondary = true, enabled = !busy) {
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
}
