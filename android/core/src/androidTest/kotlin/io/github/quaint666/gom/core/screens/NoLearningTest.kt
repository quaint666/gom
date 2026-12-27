@file:OptIn(ExperimentalComposeUiApi::class)

package io.github.quaint666.gom.core.screens

import android.view.inputmethod.EditorInfo
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.InterceptPlatformTextInput
import androidx.compose.ui.platform.PlatformTextInputMethodRequest
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import java.util.concurrent.atomic.AtomicReference
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test

/** What the keyboard is told of a field in an encrypted chat. */
class NoLearningTest {
    @get:Rule val screen = createComposeRule()

    // Requirement: MSG-68
    @Test
    fun the_keyboard_is_asked_not_to_learn_what_is_typed() {
        val options = AtomicReference<Int>()
        screen.setContent {
            // Outside the one under test, so that it sees what reaches the keyboard.
            InterceptPlatformTextInput(interceptor = { request, next ->
                next.startInputMethod(PlatformTextInputMethodRequest { info ->
                    request.createInputConnection(info).also { options.set(info.imeOptions) }
                })
            }) {
                NoLearning(true) { BasicTextField(TextFieldState(), Modifier.testTag("field")) }
            }
        }

        screen.onNodeWithTag("field").performClick()
        screen.waitUntil(10_000) { options.get() != null }

        assertTrue(options.get() and EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING != 0)
    }
}
