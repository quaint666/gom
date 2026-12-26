package io.github.quaint666.gom.core.screens

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import io.github.quaint666.gom.shared.Colours
import io.github.quaint666.gom.shared.Lists
import io.github.quaint666.gom.shared.PairColours
import io.github.quaint666.gom.shared.Tone
import io.github.quaint666.gom.shared.ViWords
import io.github.quaint666.gom.shared.Words
import io.github.quaint666.gom.core.languageFor
import io.github.quaint666.gom.core.wordsFor

/** The colours of a screen: the account's pair, light or dark as the phone is. */
class Look(val pair: PairColours, private val dark: Boolean) {
    // Pure black and the dark depth are choices of this device that the native app does not have yet.
    fun colour(tone: Tone) = Color(tone.colour(dark, pureBlack = false, lift = Lists.LIFT_DEFAULT))
}

val LocalLook = staticCompositionLocalOf<Look> { error("no look") }
val LocalWords = staticCompositionLocalOf<Words> { ViWords }
/** The code of [LocalWords]'s language. */
val LocalLanguage = staticCompositionLocalOf { "vi" }

/** The look of [palette]; a pair that is not there any more is Ngọc, the first (SET-4). */
@Composable
fun lookFor(palette: String?): Look = Look(Colours.pairs[palette] ?: Colours.pairs.getValue(Lists.palettes.first()), isSystemInDarkTheme())

/** [content] in [language]'s words, or with none the phone's (ACC-14), and in [palette]'s colours. */
@Composable
fun GomLook(language: String?, palette: String?, content: @Composable () -> Unit) {
    val phone = LocalConfiguration.current.locales[0]
    CompositionLocalProvider(
        LocalLook provides lookFor(palette), LocalWords provides wordsFor(language, phone), LocalLanguage provides languageFor(language, phone),
        content = content,
    )
}
