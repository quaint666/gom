@file:OptIn(ExperimentalComposeUiApi::class)

package io.github.quaint666.gom.core.screens

import android.view.inputmethod.EditorInfo
import androidx.compose.runtime.Composable
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.platform.InterceptPlatformTextInput
import androidx.compose.ui.platform.PlatformTextInputMethodRequest

/** While [on], asks the keyboard not to learn what is typed into a field of [content]: the words of an encrypted chat (MSG-68). */
@Composable
fun NoLearning(on: Boolean, content: @Composable () -> Unit) {
    InterceptPlatformTextInput(
        interceptor = { request, next ->
            next.startInputMethod(PlatformTextInputMethodRequest { info ->
                request.createInputConnection(info).also {
                    if (on) info.imeOptions = info.imeOptions or EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING
                }
            })
        },
        content = content,
    )
}
