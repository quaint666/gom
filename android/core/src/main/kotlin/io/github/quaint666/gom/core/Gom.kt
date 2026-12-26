package io.github.quaint666.gom.core

import android.content.Context
import android.os.Build
import io.github.quaint666.gom.Shares
import io.github.quaint666.gom.core.share.NoShortcuts
import io.github.quaint666.gom.core.share.PhoneShortcuts
import io.github.quaint666.gom.core.share.Sharing
import io.github.quaint666.gom.core.share.ShortcutPlace
import io.github.quaint666.gom.core.send.Tray
import io.github.quaint666.gom.core.send.scheduleUploads
import io.github.quaint666.gom.core.sound.AndroidMic
import io.github.quaint666.gom.core.sound.AndroidSpeaker
import io.github.quaint666.gom.core.sound.Player
import io.github.quaint666.gom.core.sound.Voice
import io.github.quaint666.gom.shared.Lists
import java.io.File

/** One Gom server as this phone holds it: the requests, what is kept and the account. One for the whole app. */
class Gom(val origin: String, val http: GomHttp, val kept: Kept, val account: Account, val chats: PhoneStore) {
    val client = ClientAddress(http, kept)
    val doors = Doors(http, account)
    val pictures = Pictures(http)
    val attachments = AttachmentPictures(http)
    val tray = Tray(http, File(kept.folder, "tray"))
    val player = Player()
    val voice = Voice(File(kept.folder, "voice"), Lists.VOICE_RATE, Lists.VOICE_SECONDS)
    /** What another app shared, copied where no backup reaches and held for the sign-in it was shared into (PLT-10, PLT-32). */
    val shares = Shares(File(kept.folder, "shares"), session = { account.session })
    val sharing = Sharing(shares)
    var shortcuts: ShortcutPlace = NoShortcuts

    init {
        account.onWiped = {
            pictures.forget()
            attachments.forget()
            tray.clear()
            player.stop()
            voice.clear()
            sharing.cancel()
            shortcuts.clear()
        }
    }

    companion object {
        fun on(context: Context, origin: String, release: String): Gom {
            val cookies = phoneCookieStore(context)
            val kept = Kept(context.noBackupFilesDir)
            val http = GomHttp(origin, release, Build.VERSION.RELEASE, cookies)
            val codes = phoneBackupCodes(context)
            val chats = LocalCopies(context)
            val account = Account(http, cookies, kept, AndroidWebViewData(context), codes, chats)
            val gom = Gom(origin.removeSuffix("/"), http, kept, account, chats)
            val app = context.applicationContext
            gom.tray.kick = { scheduleUploads(app) }
            gom.shortcuts = PhoneShortcuts(app)
            gom.player.speaker = { AndroidSpeaker(app) }
            gom.voice.mic = AndroidMic(app, Lists.VOICE_RATE)
            return gom
        }
    }
}
