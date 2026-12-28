package io.github.quaint666.gom.core.screens

import androidx.compose.runtime.Composable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.platform.LocalAutofillManager

/** What a test hears in place of the phone's autofill. */
internal val LocalSaveOffer = staticCompositionLocalOf<(() -> Unit)?> { null }

/**
 * Called when a password that was typed has been accepted, while its fields still hold it: the phone's password manager then
 * offers to save it (ACC-22). Android does not tell this by itself on a screen that changes in place.
 */
@Composable
internal fun saveOffer(): () -> Unit {
    val told = LocalSaveOffer.current
    val autofill = LocalAutofillManager.current
    return told ?: { autofill?.commit() }
}
