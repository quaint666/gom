package io.github.quaint666.gom.core.share

import android.content.Context
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Rect
import android.graphics.Typeface
import androidx.core.graphics.createBitmap
import io.github.quaint666.gom.core.Kept
import io.github.quaint666.gom.core.chats.Conversation
import io.github.quaint666.gom.core.chats.initials
import io.github.quaint666.gom.core.chats.initialsTones
import io.github.quaint666.gom.core.screens.Shade
import io.github.quaint666.gom.shared.Colours
import io.github.quaint666.gom.shared.Lists

/** What a chat's shortcut and bubble are drawn from: its picture, or initials in the app's colours for its name (NOT-27). */
data class Face(val name: String, val picture: String?, val fill: Int, val ink: Int)

fun faceOf(chat: Conversation, palette: String?, dark: Boolean, black: Boolean, lift: Int): Face {
    val name = chat.title ?: chat.peerName ?: "?"
    val (fill, ink) = initialsTones(name, Colours.pairs[palette] ?: Colours.pairs.getValue(Lists.palettes.first()))
    return Face(name, chat.avatar, fill.colour(dark, black, lift), ink.colour(dark, black, lift))
}

/** [faceOf] as this phone draws the app now; none for the announcements, which keep Gom's icon. */
fun faceOf(chat: Conversation, kept: Kept, context: Context): Face? {
    if (chat.announcements) return null
    val night = context.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES
    return faceOf(chat, kept.palette, Shade(kept.scheme).dark(night), kept.black, kept.lift ?: Lists.LIFT_DEFAULT)
}

/** An adaptive icon of [side] pixels. Android shows its middle two thirds, cut to a circle: the picture goes there. */
fun drawn(face: Face, picture: Bitmap?, side: Int): Bitmap {
    val icon = createBitmap(side, side)
    val canvas = Canvas(icon)
    canvas.drawColor(face.fill)
    val paint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
    if (picture != null) {
        val edge = minOf(picture.width, picture.height)
        val left = (picture.width - edge) / 2
        val top = (picture.height - edge) / 2
        canvas.drawBitmap(picture, Rect(left, top, left + edge, top + edge), Rect(side / 6, side / 6, side - side / 6, side - side / 6), paint)
    } else {
        paint.color = face.ink
        paint.textAlign = Paint.Align.CENTER
        paint.typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
        paint.textSize = side * 0.24f
        canvas.drawText(initials(face.name), side / 2f, side / 2f - (paint.ascent() + paint.descent()) / 2, paint)
    }
    return icon
}
