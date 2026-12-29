package io.github.quaint666.gom.core.screens

import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.Modifier
import androidx.compose.foundation.LocalIndication
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.WindowInsets
import android.app.Activity
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalView
import androidx.core.view.WindowCompat
import io.github.quaint666.gom.shared.Press
import io.github.quaint666.gom.shared.Colours
import io.github.quaint666.gom.shared.Lists
import io.github.quaint666.gom.shared.PairColours
import io.github.quaint666.gom.shared.Tone
import io.github.quaint666.gom.shared.ViWords
import io.github.quaint666.gom.shared.Words
import io.github.quaint666.gom.core.languageFor
import io.github.quaint666.gom.core.wordsFor

/** How this device draws: "system" (or null), "light" or "dark", pure black, and how deep dark is (SET-5). */
data class Shade(val scheme: String? = null, val black: Boolean = false, val lift: Int = Lists.LIFT_DEFAULT) {
    fun dark(system: Boolean): Boolean = when (scheme) {
        "light" -> false
        "dark" -> true
        else -> system
    }
}

/** The colours of a screen: the account's pair, drawn as this device is set. */
class Look(val pair: PairColours, val dark: Boolean, private val shade: Shade) {
    fun colour(tone: Tone) = Color(tone.colour(dark, shade.black, shade.lift))
}

val LocalShade = staticCompositionLocalOf { Shade() }
val LocalLook = staticCompositionLocalOf<Look> { error("no look") }
val LocalWords = staticCompositionLocalOf<Words> { ViWords }
/** The code of [LocalWords]'s language. */
val LocalLanguage = staticCompositionLocalOf { "vi" }

/** The look of [palette]; a pair that is not there any more is Ngọc, the first (SET-4). */
@Composable
fun lookFor(palette: String?): Look {
    val shade = LocalShade.current
    return Look(Colours.pairs[palette] ?: Colours.pairs.getValue(Lists.palettes.first()), shade.dark(isSystemInDarkTheme()), shade)
}

/**
 * [content] in [language]'s words, or with none the phone's (ACC-14), in [palette]'s colours and drawn as [shade] says, also the
 * icons of Android's bars over it.
 */
@Composable
fun GomLook(language: String?, palette: String?, shade: Shade = Shade(), content: @Composable () -> Unit) {
    val phone = LocalConfiguration.current.locales[0]
    CompositionLocalProvider(LocalShade provides shade) {
        val look = lookFor(palette)
        val view = LocalView.current
        SideEffect {
            val window = (view.context as? Activity)?.window ?: return@SideEffect
            val bars = WindowCompat.getInsetsController(window, view)
            bars.isAppearanceLightStatusBars = look.colour(look.pair.btn).luminance() > 0.5f
            bars.isAppearanceLightNavigationBars = !look.dark
        }
        CompositionLocalProvider(
            LocalLook provides look, LocalWords provides wordsFor(language, phone), LocalLanguage provides languageFor(language, phone),
            LocalIndication provides Press(look.colour(look.pair.text)),
            content = content,
        )
    }
}

/** Android's status bar filled in the pair's colour, as the live app's is (its page's `theme-color`). */
@Composable
internal fun Modifier.statusBarFilled(): Modifier {
    val colour = LocalLook.current.colour(LocalLook.current.pair.btn)
    val bar = WindowInsets.statusBars
    return drawWithContent {
        drawContent()
        drawRect(colour, size = Size(size.width, bar.getTop(this).toFloat()))
    }
}
