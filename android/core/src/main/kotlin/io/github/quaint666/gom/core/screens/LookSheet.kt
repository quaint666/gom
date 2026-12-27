package io.github.quaint666.gom.core.screens

import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import io.github.quaint666.gom.core.chats.Conversation
import io.github.quaint666.gom.shared.Lists

/**
 * A conversation's colour and background (SET-7), for this person alone or for everyone in it, each may be left to the other or to
 * each person's own. [save] gets whether it is for this person only, and the two codes, null where none is chosen.
 */
@Composable
internal fun LookSheet(chat: Conversation, error: String?, busy: Boolean, close: () -> Unit, save: (Boolean, String?, String?) -> Unit) {
    val words = LocalWords.current
    var own by rememberSaveable(chat.id) { mutableStateOf(true) }
    var palette by rememberSaveable(chat.id) { mutableStateOf(chat.ownPalette) }
    var pattern by rememberSaveable(chat.id) { mutableStateOf(chat.ownPattern) }
    // What is drawn where this chat says nothing: the account's own.
    val account = LocalAppearance.current
    val shownPalette = palette ?: chat.sharedPalette.takeIf { own } ?: account.palette
    val shownPattern = pattern ?: chat.sharedPattern.takeIf { own } ?: account.pattern ?: Lists.patterns.first()
    val each = if (own) words.chat.lookFollow else words.chat.lookEach
    Sheet(words.chat.look, close) {
        ErrorBox(error)
        Segments(listOf(true to words.chat.lookOnlyMe, false to words.chat.lookEveryone), own) { mine ->
            own = mine
            palette = if (mine) chat.ownPalette else chat.sharedPalette
            pattern = if (mine) chat.ownPattern else chat.sharedPattern
        }
        Hint(if (own) words.chat.lookNoteMe else words.chat.lookNote)
        CompositionLocalProvider(LocalLook provides lookFor(shownPalette)) { Preview(shownPattern) }
        Hint("${palette?.let { paletteName(words, it) } ?: each} · ${pattern?.let { patternName(words, it) } ?: each}", centred = true)
        SectionTitle(words.chat.lookColour)
        PaletteDots(palette, each) { palette = it }
        SectionTitle(words.chat.lookPattern)
        PatternTiles(pattern, each, account.pattern ?: Lists.patterns.first()) { pattern = it }
        Button(words.chat.lookSave, enabled = !busy) { save(own, palette, pattern) }
        Button(words.common.cancel, secondary = true, act = close)
    }
}
