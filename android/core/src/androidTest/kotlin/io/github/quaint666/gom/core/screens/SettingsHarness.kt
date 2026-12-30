package io.github.quaint666.gom.core.screens

import android.net.Uri
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.ComposeContentTestRule
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.semantics.SemanticsActions
import io.github.quaint666.gom.core.Gom
import io.github.quaint666.gom.core.Me
import org.json.JSONObject

/** Settings by itself, as a signed-in member's chats show it: no socket and no chat list behind it. */
class SettingsHarness(val phone: Phone) {
    val opened = mutableListOf<String>()
    var signedOut = false
    lateinit var gom: Gom
    lateinit var appearance: Appearance

    fun prepare() {
        phone.kept.language = "en"
        phone.cookies.put("__Host-gom", "s1")
        gom = phone.gom()
        appearance = Appearance(gom.kept)
    }

    @Composable
    fun Settings(start: String? = null) {
        CompositionLocalProvider(LocalAppearance provides appearance, LocalBrowse provides { address: Uri -> opened += address.toString() }) {
            GomLook(appearance.language, appearance.palette, appearance.shade) {
                // As the app has it: a sheet opened in a page stands over the whole screen.
                SheetsOver {
                    SettingsScreen(gom, Me("u1", "minh_tam", "Minh Tâm"), unsent = { 0 }, signOut = { null }, signedOut = { signedOut = true }, start = start)
                }
            }
        }
    }
}

/** `GET /api/me` of a member, with whatever [set] changes. */
fun profile(set: JSONObject.() -> Unit = {}): String = JSONObject()
    .put("id", "u1").put("gomId", "minh_tam").put("displayName", "Minh Tâm").put("isOwner", false).put("readReceipts", true)
    .put("language", "en").put("palette", "ngoc").put("pattern", "plain").apply(set).toString()

fun facts(release: String = "3.7.0", source: String? = "https://example.com/source"): String = JSONObject()
    .put("release", release).put("source", source).put("limits", JSONObject().put("nameChars", 40)).toString()

/** Taps what reads [words] or is called so by a screen reader: its click, not a touch at a place. */
fun ComposeContentTestRule.press(words: String, scroll: Boolean = true) {
    val node = onNode((hasText(words) or hasContentDescription(words)) and hasClickAction() and !hasSetTextAction())
    if (scroll) node.performScrollTo()
    node.performSemanticsAction(SemanticsActions.OnClick)
}
