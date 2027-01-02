package io.github.quaint666.gom.core.screens

import android.net.Uri
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import io.github.quaint666.gom.core.Kept
import io.github.quaint666.gom.shared.Lists

/**
 * How the app looks and speaks, as [kept] holds it and every screen follows it at once: the account's language, colour pair and
 * background, and this device's light or dark (SET-4, SET-5, ACC-14).
 */
class Appearance(private val kept: Kept) {
    var language by mutableStateOf(kept.language)
        private set
    var palette by mutableStateOf(kept.palette)
        private set
    var pattern by mutableStateOf(kept.pattern)
        private set
    var shade by mutableStateOf(Shade(kept.scheme, kept.black, kept.lift ?: Lists.LIFT_DEFAULT))
        private set

    fun speak(code: String?) {
        kept.language = code
        language = code
    }

    fun paint(code: String?) {
        kept.palette = code
        palette = code
    }

    fun background(code: String?) {
        kept.pattern = code
        pattern = code
    }

    fun draw(next: Shade) {
        kept.scheme = next.scheme
        kept.black = next.black
        kept.lift = next.lift
        shade = next
    }

    /** What an answer of the server put in [kept]. */
    fun reload() {
        language = kept.language
        palette = kept.palette
        pattern = kept.pattern
        shade = Shade(kept.scheme, kept.black, kept.lift ?: Lists.LIFT_DEFAULT)
    }
}

val LocalAppearance = staticCompositionLocalOf<Appearance> { error("no appearance") }

/** Opens an address outside the app. */
val LocalBrowse = staticCompositionLocalOf<(Uri) -> Unit> { {} }
