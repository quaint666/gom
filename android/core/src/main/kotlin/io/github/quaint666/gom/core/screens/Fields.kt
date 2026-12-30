package io.github.quaint666.gom.core.screens

import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicSecureTextField
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.input.InputTransformation
import androidx.compose.foundation.text.input.KeyboardActionHandler
import androidx.compose.foundation.text.input.TextFieldDecorator
import androidx.compose.foundation.text.input.TextFieldLineLimits
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.TextObfuscationMode
import androidx.compose.foundation.text.input.clearText
import androidx.compose.foundation.text.input.maxLengthTrim
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.contentType
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.toggleableState
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp

/**
 * One field: its [label] (read with it by TalkBack), what was typed, and a [hint] under it. [kind] tells Android's password manager
 * what it holds (ACC-22). Nothing typed is corrected or given a capital: these are names, secrets and codes (ACC-15).
 * [hidden] is given for a password only, and says whether it is drawn as dots.
 */
@Composable
fun Field(
    label: String, state: TextFieldState, kind: ContentType, keyboard: KeyboardType, modifier: Modifier = Modifier,
    onDone: (() -> Unit)? = null, prefix: String? = null, hidden: Boolean? = null, hint: String? = null, focus: FocusRequester? = null,
    most: Int? = null, lines: Int = 1, aside: (@Composable () -> Unit)? = null, trailing: (@Composable () -> Unit)? = null,
    placeholder: String? = null,
    /** What stands at the far end of the label's line (`.label-row`). */
    beside: (@Composable () -> Unit)? = null,
) {
    val look = LocalLook.current
    var focused by remember { mutableStateOf(false) }
    val shape = RoundedCornerShape(8.dp)
    val box = Modifier.fillMaxWidth().then(if (focus == null) Modifier else Modifier.focusRequester(focus))
        .onFocusChanged { focused = it.isFocused }.semantics { contentType = kind }
    val options = KeyboardOptions(
        capitalization = KeyboardCapitalization.None, autoCorrectEnabled = false, keyboardType = keyboard,
        // In a field of several lines the keyboard's key makes a new line.
        imeAction = if (lines > 1) ImeAction.Default else if (onDone == null) ImeAction.Next else ImeAction.Done,
    )
    val action = onDone?.let { done -> KeyboardActionHandler { done() } }
    val text = style(look.pair.text, 16)
    val cursor = SolidColor(look.colour(look.pair.text))
    val decorator = TextFieldDecorator { input ->
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            if (beside == null) BasicText(label, style = style(look.pair.text, 14, FontWeight.SemiBold))
            else Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                BasicText(label, Modifier.weight(1f), style = style(look.pair.text, 14, FontWeight.SemiBold))
                beside()
            }
            Row(
                Modifier.fillMaxWidth().heightIn(min = 48.dp).clip(shape).background(look.colour(look.pair.surface))
                    .border(if (focused) 2.dp else 1.dp, look.colour(if (focused) look.pair.btn else look.pair.edge), shape)
                    .padding(start = 14.dp, end = if (trailing == null) 14.dp else 2.dp),
                verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                prefix?.let { BasicText(it, style = style(look.pair.muted, 16)) }
                Box(Modifier.weight(1f)) {
                    // What an empty box says in itself; TalkBack has the label.
                    if (state.text.isEmpty()) placeholder?.let { BasicText(it, Modifier.clearAndSetSemantics {}, style = style(look.pair.muted, 16)) }
                    input()
                }
                trailing?.invoke()
            }
        }
    }
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        if (hidden == null) {
            BasicTextField(
                state, box, inputTransformation = most?.let { InputTransformation.maxLengthTrim(it) }, textStyle = text,
                keyboardOptions = options, onKeyboardAction = action, lineLimits = if (lines == 1) TextFieldLineLimits.SingleLine else TextFieldLineLimits.MultiLine(lines, lines + 2), cursorBrush = cursor,
                decorator = decorator,
            )
        } else {
            BasicSecureTextField(
                state, box, textStyle = text, keyboardOptions = options, onKeyboardAction = action, cursorBrush = cursor,
                textObfuscationMode = if (hidden) TextObfuscationMode.Hidden else TextObfuscationMode.Visible, decorator = decorator,
            )
        }
        aside?.invoke()
        hint?.let { Hint(it) }
    }
}

/** The two-step code, or with [backup] the backup code; the link under it swaps the two (ACC-11, ACC-29). */
@Composable
fun CodeField(code: TextFieldState, backup: Boolean, setBackup: (Boolean) -> Unit, onDone: (() -> Unit)? = null, focus: FocusRequester? = null) {
    val words = LocalWords.current.account
    val swap = @Composable {
        LinkWords(if (backup) words.usePhoneCode else words.useBackup, strong = true) {
            setBackup(!backup)
            code.clearText()
        }
    }
    if (backup) {
        Field(words.backupCode, code, ContentType.Password, KeyboardType.Ascii, onDone = onDone, focus = focus, most = 40, aside = swap)
    } else {
        Field(words.code, code, ContentType.SmsOtpCode, KeyboardType.Number, onDone = onDone, focus = focus, most = 7, aside = swap)
    }
}

/** The Gom ID. */
@Composable
fun IdField(state: TextFieldState, hint: String? = null) =
    Field("Gom ID", state, ContentType.Username, KeyboardType.Email, prefix = "@", hint = hint)

/** One password field (never asked twice), with the button that shows and hides it (ACC-22). Pasting is allowed. */
@Composable
fun PasswordField(
    label: String, state: TextFieldState, new: Boolean, shown: Boolean, toggle: () -> Unit, onDone: (() -> Unit)? = null,
    hint: String? = null, aside: (@Composable () -> Unit)? = null, beside: (@Composable () -> Unit)? = null,
) {
    val look = LocalLook.current
    val name = LocalWords.current.account.showPassword
    Field(
        label, state, if (new) ContentType.NewPassword else ContentType.Password, KeyboardType.Password, onDone = onDone,
        hidden = !shown, hint = hint, aside = aside, beside = beside,
        trailing = {
            Box(
                Modifier.size(44.dp).clip(CircleShape).clickable(role = Role.Button, onClick = toggle).semantics {
                    contentDescription = name
                    toggleableState = ToggleableState(shown)
                },
                contentAlignment = Alignment.Center,
            ) {
                Icon(
                    look.colour(if (shown) look.pair.link else look.pair.muted),
                    "M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z", "M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z",
                )
            }
        },
    )
}
