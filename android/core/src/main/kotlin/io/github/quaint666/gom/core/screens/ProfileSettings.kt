package io.github.quaint666.gom.core.screens

import android.content.ClipData
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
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
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.ClipEntry
import androidx.compose.ui.platform.LocalClipboard
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import io.github.quaint666.gom.core.Crop
import io.github.quaint666.gom.core.Gom
import io.github.quaint666.gom.core.number
import io.github.quaint666.gom.core.settings.PictureKind
import io.github.quaint666.gom.core.settings.Profile
import io.github.quaint666.gom.core.text
import io.github.quaint666.gom.shared.Colours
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
            NavGroup {
                NameAndAbout(data, profile, sending) { status = it }
                KvRow(words.settings.gomId, "@${profile.gomId}")
                FriendLink("${gom.origin}/add/${profile.gomId}") { status = it }
            }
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
    val cover by produceState(profile.cover?.let(gom.pictures::held), profile.cover) {
        value = profile.cover?.let { withContext(Dispatchers.IO) { gom.pictures.load(it, "covers") } }
    }
    val card = RoundedCornerShape(16.dp)
    Column(Modifier.fillMaxWidth().clip(card).background(look.colour(look.pair.surface)).border(1.dp, look.colour(look.pair.border), card)) {
        val shape = if (coverWide > 0 && coverHigh > 0) coverWide.toFloat() / coverHigh else COVER_SHAPE
        Box(Modifier.fillMaxWidth().aspectRatio(shape)) {
            Box(Modifier.fillMaxSize().background(look.colour(look.pair.tint))
                .opensLarge(profile.cover?.let { LargePicture(it, profile.displayName, cover = true) }, words.chat.viewCover)) {
                cover?.let { Image(it.asImageBitmap(), null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop) }
            }
            Row(
                Modifier.align(Alignment.BottomEnd).padding(10.dp).clip(RoundedCornerShape(8.dp)).background(look.colour(look.pair.surface))
                    .clickable(role = Role.Button) { coverPicker.launch(pictures) }.heightIn(min = 36.dp).padding(horizontal = 12.dp),
                horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(look.colour(look.pair.text), *CAMERA_STROKES, size = 16.dp)
                BasicText(if (profile.cover == null) words.settings.addCover else words.settings.changeCover, style = style(look.pair.text, 14, FontWeight.SemiBold))
            }
        }
        // As the pages lay it: the picture 28 over the cover's lower edge, the names starting 12 under it.
        Row(Modifier.fillMaxWidth().padding(horizontal = 14.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            val large = profile.avatar?.let { LargePicture(it, profile.displayName) }
            val choose = if (profile.avatar == null) words.settings.choosePicture else words.settings.changePicture
            // The picture stands over the cover's lower edge, ringed in the card's colour, the camera on its corner.
            Box(Modifier.layout { picture, within ->
                val placed = picture.measure(within)
                val over = 28.dp.roundToPx()
                layout(placed.width, placed.height - over) { placed.place(0, -over) }
            }.size(88.dp)) {
                Box(Modifier.size(88.dp).clip(CircleShape).background(look.colour(look.pair.surface)), contentAlignment = Alignment.Center) {
                    Box(Modifier.clip(CircleShape).opensLarge(large, words.chat.viewAvatar)) { Avatar(profile.displayName, profile.avatar, gom.pictures, 80.dp) }
                }
                Box(
                    Modifier.align(Alignment.BottomEnd).offset(4.dp, 4.dp).size(36.dp).clip(CircleShape).background(look.colour(look.pair.btn))
                        .clickable(role = Role.Button) { avatarPicker.launch(pictures) }.semantics { contentDescription = choose },
                    contentAlignment = Alignment.Center,
                ) { Icon(look.colour(Colours.onBtn), *CAMERA_STROKES, size = 18.dp) }
            }
            Column(Modifier.weight(1f).padding(top = 12.dp)) {
                BasicText(profile.displayName, style = style(look.pair.text, 19, FontWeight.Bold))
                BasicText("@${profile.gomId}", style = style(look.pair.muted, 14))
            }
        }
        if (profile.avatar != null || profile.cover != null) FlowRow(Modifier.fillMaxWidth().padding(start = 14.dp, end = 14.dp, top = 12.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            if (profile.avatar != null) SmallButton(words.settings.removePicture) { remove(PictureKind.AVATAR) }
            if (profile.cover != null) SmallButton(words.settings.removeCover) { remove(PictureKind.COVER) }
        }
        Spacer(Modifier.height(14.dp))
    }
}

private const val COVER_SHAPE = 1600f / 600f

internal val CAMERA_STROKES = arrayOf("M4 8h3l2-3h6l2 3h3v11H4z", "M12 10a3 3 0 1 0 0 6 3 3 0 0 0 0 -6z")
internal val PENCIL_STROKES = arrayOf("M4 20h4L19 9l-4-4L4 16v4z", "M13.5 6.5l4 4")
private val COPY = arrayOf("M9 9h10v10H9z", "M5 15V5h10")

/** A row of the profile's card: what it is, small, over what it holds; with [act], a pencil and the way to change it. */
@Composable
private fun KvRow(label: String, value: String, act: (() -> Unit)? = null, empty: Boolean = false, aside: (@Composable () -> Unit)? = null) {
    val look = LocalLook.current
    Row(
        Modifier.fillMaxWidth().background(look.colour(look.pair.surface))
            .then(if (act == null) Modifier else Modifier.clickable(role = Role.Button, onClick = act))
            .heightIn(min = 58.dp).padding(horizontal = 14.dp, vertical = 8.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            BasicText(label, style = style(look.pair.muted, 13))
            BasicText(value, style = if (empty) style(look.pair.muted, 16) else style(look.pair.text, 16, FontWeight.SemiBold))
        }
        if (act != null) Icon(look.colour(look.pair.muted), *PENCIL_STROKES, size = 18.dp)
        aside?.invoke()
    }
}

/** What an opened row shows under itself, in the card. */
@Composable
private fun KvEditor(content: @Composable ColumnScope.() -> Unit) = Column(
    Modifier.fillMaxWidth().background(LocalLook.current.colour(LocalLook.current.pair.surface)).padding(14.dp),
    verticalArrangement = Arrangement.spacedBy(10.dp), content = content,
)

/** Each is opened to change it. What is typed stays when the phone turns or the app is left, until it is saved (SET-15). */
@Composable
private fun NameAndAbout(data: SettingsData, profile: Profile, sending: Sending, said: (String?) -> Unit) {
    val words = LocalWords.current
    val limits = data.limits
    var naming by rememberSaveable { mutableStateOf(false) }
    var telling by rememberSaveable { mutableStateOf(false) }

    KvRow(words.settings.displayName, profile.displayName, act = { naming = !naming })
    if (naming) KvEditor {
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
    KvRow(words.common.about, profile.about ?: words.settings.noAbout, act = { telling = !telling }, empty = profile.about == null)
    if (telling) KvEditor {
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
    val look = LocalLook.current
    KvRow(words.settings.friendLink, link, aside = {
        Box(
            Modifier.size(48.dp).clip(CircleShape).clickable(role = Role.Button) {
                scope.launch {
                    clipboard.setClipEntry(ClipEntry(ClipData.newPlainText(null, link)))
                    said(words.friends.copied)
                }
            }.semantics { contentDescription = words.friends.copyLink },
            contentAlignment = Alignment.Center,
        ) { Icon(look.colour(look.pair.text), *COPY, size = 20.dp) }
    })
}
