package io.github.quaint666.gom

import android.app.PendingIntent
import androidx.core.app.NotificationCompat
import androidx.core.graphics.drawable.IconCompat

/** The height a bubble's window asks for, in dp. */
private const val HEIGHT = 600

/** The bubble's details on a notification; [hushed]: its entry in the shade is out of sight. */
internal fun bubbleOf(open: PendingIntent, icon: IconCompat, hushed: Boolean): NotificationCompat.BubbleMetadata =
    NotificationCompat.BubbleMetadata.Builder(open, icon).setDesiredHeight(HEIGHT).setSuppressNotification(hushed).build()

/** What a chat's notification needs for Android to offer it as a bubble (NOT-27): the chat's shortcut, and the window to open. */
data class Bubble(val shortcut: String, val open: PendingIntent, val icon: IconCompat)

/** What becomes of a notification that is done with. */
enum class Close { CANCEL, HUSH }

/** Android takes a bubble down with its notification, so a bubbled one stays, out of sight (NOT-29). */
fun closing(bubbled: Boolean): Close = if (bubbled) Close.HUSH else Close.CANCEL

/** How many of a notification's [lines] a new message goes under: none once they were [read]. */
fun linesKept(read: Boolean, lines: Int): Int = if (read) 0 else lines
