package io.github.quaint666.gom.core.screens

import android.content.ClipData
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.ClipEntry
import androidx.compose.ui.platform.LocalClipboard
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import io.github.quaint666.gom.core.Crop
import io.github.quaint666.gom.core.Gom
import io.github.quaint666.gom.core.number
import io.github.quaint666.gom.core.settings.PictureKind
import io.github.quaint666.gom.core.settings.Profile
import io.github.quaint666.gom.core.text
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** The largest picture read when the server has not said its limit. */
internal const val MOST_PICTURE_BYTES = 20 * 1024 * 1024

/** The pictures, the name others see, "About", the Gom ID and the friend link (SET-13, ACC-4, ACC-19). */
@Composable
internal fun ProfilePart(gom: Gom, data: SettingsData, back: () -> Unit) {
    val words = LocalWords.current
    val sending = rememberSending()
    var status by remember { mutableStateOf<String?>(null) }
    val limits = data.limits
    SettingsPage(words.settings.profile, back) {
        ErrorBox(sending.failure?.let { words.saySettings(it, limits) })
        val profile = data.profile
        if (profile == null) {
            Hint(words.common.loading)
        } else {
            Pictured(gom, data, profile, sending) { status = it }
            NameAndAbout(data, profile, sending) { status = it }
            Hint("${words.settings.gomId}: @${profile.gomId}")
            FriendLink("${gom.origin}/add/${profile.gomId}") { status = it }
            status?.let { Hint(it, centred = true) }
            Hint(words.settings.profileNote)
        }
    }
}

/** The cover and the picture over the name, each added or removed through Android's own picker, which needs no permission. */
@Composable
private fun Pictured(gom: Gom, data: SettingsData, profile: Profile, sending: Sending, said: (String?) -> Unit) {
    val words = LocalWords.current
    val look = LocalLook.current
    val context = LocalContext.current.applicationContext

    fun send(kind: PictureKind, uri: Uri, crop: Crop?) {
        val most = data.limits.number("imageBytes").takeIf { it > 0 } ?: MOST_PICTURE_BYTES
        said(words.settings.saving)
        sending.send(
            {
                data.api.setPictureAt(kind.path + crop?.query().orEmpty(), context.contentResolver.getType(uri),
                    { context.contentResolver.openInputStream(uri) }, most)
            },
            stay = true, refused = { said(null); false },
        ) { answer ->
            data.profile = data.profile?.let {
                if (kind == PictureKind.AVATAR) it.copy(avatar = answer.body.text("avatar")) else it.copy(cover = answer.body.text("cover"))
            }
            said(words.settings.pictureSaved)
        }
    }

    fun remove(kind: PictureKind) = sending.send({ data.api.removePicture(kind) }, stay = true) {
        data.profile = data.profile?.let { if (kind == PictureKind.AVATAR) it.copy(avatar = null) else it.copy(cover = null) }
        said(words.settings.pictureRemoved)
    }

    // Before it is sent, the part to keep is chosen (MED-13); a cover is a wide strip of the server's shape.
    val coverWide = data.limits.number("coverWidth")
    val coverHigh = data.limits.number("coverHeight")
    val avatarCrop = rememberCropping(ratio = 1f) { uri, crop -> send(PictureKind.AVATAR, uri, crop) }
    val coverCrop = rememberCropping(
        ratio = if (coverWide > 0 && coverHigh > 0) coverWide.toFloat() / coverHigh else null, cover = true,
    ) { uri, crop -> send(PictureKind.COVER, uri, crop) }
    val avatarPicker = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri -> uri?.let(avatarCrop) }
    val coverPicker = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri -> uri?.let(coverCrop) }
    val pictures = PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)
    // A plain band where there is no cover.
    val cover by produceState<android.graphics.Bitmap?>(null, profile.cover) {
        value = profile.cover?.let { withContext(Dispatchers.IO) { gom.pictures.load(it, "covers") } }
    }
    Box(Modifier.fillMaxWidth().aspectRatio(3f).clip(RoundedCornerShape(12.dp)).background(look.colour(look.pair.tint))
        .opensLarge(profile.cover?.let { LargePicture(it, profile.displayName, cover = true) }, words.chat.viewCover)) {
        cover?.let { Image(it.asImageBitmap(), null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop) }
    }
    Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
        val large = profile.avatar?.let { LargePicture(it, profile.displayName) }
        Box(Modifier.clip(CircleShape).opensLarge(large, words.chat.viewAvatar)) { Avatar(profile.displayName, profile.avatar, gom.pictures, 96.dp) }
    }
    Title(profile.displayName)
    FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally)) {
        LinkWords(if (profile.avatar == null) words.settings.choosePicture else words.settings.changePicture) { avatarPicker.launch(pictures) }
        if (profile.avatar != null) LinkWords(words.settings.removePicture) { remove(PictureKind.AVATAR) }
        LinkWords(if (profile.cover == null) words.settings.addCover else words.settings.changeCover) { coverPicker.launch(pictures) }
        if (profile.cover != null) LinkWords(words.settings.removeCover) { remove(PictureKind.COVER) }
    }
}

/** Each is opened to change it. What is typed stays when the phone turns or the app is left, until it is saved (SET-15). */
@Composable
private fun NameAndAbout(data: SettingsData, profile: Profile, sending: Sending, said: (String?) -> Unit) {
    val words = LocalWords.current
    val limits = data.limits
    var naming by rememberSaveable { mutableStateOf(false) }
    var telling by rememberSaveable { mutableStateOf(false) }

    SettingsRow(words.settings.displayName, profile.displayName) { naming = !naming }
    if (naming) {
        val name = rememberSaveable(saver = TextFieldState.Saver) { TextFieldState(profile.displayName) }
        Field(words.settings.displayName, name, ContentType.PersonFullName, KeyboardType.Text, hint = words.settings.displayNameHint(profile.gomId),
            most = limits.number("nameChars").takeIf { it > 0 })
        Button(words.settings.saveName, enabled = !sending.busy) {
            sending.send({ data.api.nickname(name.text.toString()) }, stay = true) { answer ->
                data.profile = data.profile?.copy(displayName = answer.body.text("displayName") ?: name.text.toString())
                naming = false
                said(words.settings.saved)
            }
        }
    }
    SettingsRow(words.common.about, profile.about ?: words.settings.noAbout) { telling = !telling }
    if (telling) {
        val about = rememberSaveable(saver = TextFieldState.Saver) { TextFieldState(profile.about.orEmpty()) }
        Field(words.common.about, about, ContentType.PersonFullName, KeyboardType.Text,
            hint = words.settings.aboutHint(limits.number("aboutChars"), limits.number("aboutLines")),
            most = limits.number("aboutChars").takeIf { it > 0 }, lines = 3)
        Button(words.settings.saveAbout, enabled = !sending.busy) {
            sending.send({ data.api.about(about.text.toString()) }, stay = true) { answer ->
                data.profile = data.profile?.copy(about = answer.body.text("about"))
                telling = false
                said(words.settings.saved)
            }
        }
    }
}

/** The link that lets someone send a friend request, with a way to copy it. */
@Composable
private fun FriendLink(link: String, said: (String?) -> Unit) {
    val words = LocalWords.current
    val clipboard = LocalClipboard.current
    val scope = rememberCoroutineScope()
    Hint("${words.settings.friendLink}: $link")
    Button(words.friends.copyLink, secondary = true) {
        scope.launch {
            clipboard.setClipEntry(ClipEntry(ClipData.newPlainText(null, link)))
            said(words.friends.copied)
        }
    }
}
