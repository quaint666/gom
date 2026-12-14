package io.github.quaint666.gom.calls

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.github.quaint666.gom.R

/** Before Android 15, Gom's own word before Android's question: what pops up on screen is seen by them too. */
@Composable
internal fun ShareWarning(onCancel: () -> Unit, onContinue: () -> Unit) {
    val c = palette()
    Box(Modifier.fillMaxSize().background(Color.Black.copy(alpha = .5f)).clickable(onClick = onCancel).padding(24.dp), contentAlignment = Alignment.Center) {
        Column(Modifier.widthIn(max = 320.dp).clip(RoundedCornerShape(16.dp)).background(c.surface).clickable(enabled = false) {}.padding(20.dp)) {
            BasicText(stringResource(R.string.call_share_warning), style = TextStyle(color = c.text, fontSize = 16.sp))
            Row(Modifier.fillMaxWidth().padding(top = 16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End)) {
                Choice(stringResource(R.string.call_cancel), c.surface, c.text, onCancel)
                Choice(stringResource(R.string.call_continue), c.btn, Color.White, onContinue)
            }
        }
    }
}

@Composable
private fun Choice(label: String, fill: Color, ink: Color, onClick: () -> Unit) {
    Box(Modifier.heightIn(min = 48.dp).clip(CircleShape).background(fill).clickable(role = Role.Button, onClick = onClick).padding(horizontal = 20.dp),
        contentAlignment = Alignment.Center) {
        BasicText(label, style = TextStyle(color = ink, fontSize = 15.sp))
    }
}
