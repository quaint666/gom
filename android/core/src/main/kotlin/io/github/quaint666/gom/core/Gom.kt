package io.github.quaint666.gom.core

import androidx.compose.runtime.setValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.getValue
import android.content.Context
import android.net.ConnectivityManager
import android.os.Build
import android.os.SystemClock
import io.github.quaint666.gom.Shares
import io.github.quaint666.gom.core.calls.NoCalls
import io.github.quaint666.gom.core.calls.NoRooms
import io.github.quaint666.gom.core.calls.PhoneCalls
import io.github.quaint666.gom.core.calls.PhoneRooms
import io.github.quaint666.gom.core.chats.Conversation
import io.github.quaint666.gom.core.chats.find
import io.github.quaint666.gom.core.e2e.E2e
import io.github.quaint666.gom.core.e2e.PhoneKeys
import io.github.quaint666.gom.core.e2e.ReadableWords
import io.github.quaint666.gom.core.e2e.WordStore
import io.github.quaint666.gom.core.e2e.beginsKeys
import io.github.quaint666.gom.core.e2e.orSealedBy
import io.github.quaint666.gom.core.notify.NoNotices
import io.github.quaint666.gom.core.notify.PhoneNotices
import io.github.quaint666.gom.core.notify.Watching
import io.github.quaint666.gom.core.screens.KeyScreens
import io.github.quaint666.gom.core.screens.PersonChats
import io.github.quaint666.gom.core.send.Tray
import io.github.quaint666.gom.core.send.prepareMedia
import io.github.quaint666.gom.core.send.preparePicture
import io.github.quaint666.gom.core.send.scheduleUploads
import io.github.quaint666.gom.core.share.NoShortcuts
import io.github.quaint666.gom.core.share.PhoneShortcuts
import io.github.quaint666.gom.core.share.Sharing
import io.github.quaint666.gom.core.share.ShortcutPlace
import io.github.quaint666.gom.core.sound.AndroidMic
import io.github.quaint666.gom.core.sound.AndroidSpeaker
import io.github.quaint666.gom.core.sound.Player
import io.github.quaint666.gom.core.sound.Voice
import io.github.quaint666.gom.core.stickers.Recents
import io.github.quaint666.gom.core.stickers.StickerArt
import io.github.quaint666.gom.core.video.AndroidVideoCodec
import io.github.quaint666.gom.core.video.VideoMaker
import io.github.quaint666.gom.shared.Lists
import org.json.JSONArray
import org.json.JSONException
import java.io.File

/** One Gom server as this phone holds it: the requests, what is kept and the account. One for the whole app. */
class Gom(val origin: String, val http: GomHttp, val kept: Kept, val account: Account, val chats: PhoneStore,
    val keys: PhoneKeys? = null) {
    val client = ClientAddress(http, kept)
    val pages = KeptPages(http, kept.folder)
    val doors = Doors(http, account)
    /** Files and pictures as they were fetched, in no backup (MED-45). */
    val media = MediaKept(File(kept.folder, "media")) { kept.mediaMost ?: MEDIA_CHOICES.first() }
    val pictures = Pictures(http, media)
    val attachments = AttachmentPictures(http, media) { (chats as? LocalCopies)?.carries(it) == true }
    private val videos = VideoMaker(AndroidVideoCodec())
    val tray = Tray(http, File(kept.folder, "tray"), videos)
    val player = Player()
    /** The sounds each open conversation has: one playing stops once none of them has it. */
    val sounds = Drawn()
    val stickers = StickerArt(http, File(kept.folder, "stickers"))
    val recents = Recents(File(kept.folder, "recents.json"))
    val voice = Voice(File(kept.folder, "voice"), Lists.VOICE_RATE, Lists.VOICE_SECONDS)
    /** What another app shared, copied where no backup reaches and held for the sign-in it was shared into (PLT-10, PLT-32). */
    val shares = Shares(File(kept.folder, "shares"), session = { account.session })
    val sharing = Sharing(shares)
    var shortcuts: ShortcutPlace = NoShortcuts
    init {
        keys?.wiped = {
            (chats as? WordStore)?.forgetWords()
            media.clear()
            seen.forget()
        }
        (chats as? LocalCopies)?.left = media::keepOnly
    }

    val seen = Seen { account.session }

    /** The server's word on this device's keys, from the screen that asks first to the chats that ask next (PLT-57). */
    val keyAnswer = HandOver(SystemClock::elapsedRealtime)

    /** The encrypted chats; null where this phone keeps no keys. */
    var e2e: E2e? = keys?.let {
        E2e(it, send = { method, path, json -> http.send(method, path, json) },
            refreshDays = { client.kept()?.limits?.get("keyRefreshDays") as? Long }, words = chats as? WordStore, handed = keyAnswer::take,
            listed = { keptRow(it)?.thread?.group })
    }
    /** What the recovery-key screens hold while the app runs, and never on the disk (E2E-114). */
    val keyScreens = KeyScreens()

    private var person: PersonChats? = null
    private var holders = 0

    /** [me]'s chats, shared by every window that shows them; [give] them back when a window goes. */
    @Synchronized
    internal fun take(me: Me): PersonChats {
        // One whose sign-in the server ended stays ended: a new sign-in gets its own.
        val held = person?.takeIf { it.owner == me.id && !it.list.state.ended } ?: PersonChats(this, me).also {
            person?.close()
            person = it
            holders = 0
        }
        holders++
        return held
    }

    @Synchronized
    internal fun give(chats: PersonChats) {
        if (chats === person && --holders == 0) closeChats()
    }

    @Synchronized
    private fun closeChats() {
        person?.close()
        person = null
    }

    /** The phone's notifications, as the app around the screens has them. */
    var notices: PhoneNotices = NoNotices
    /** The chat on screen, told to [notices] (NOT-9). */
    val watching = Watching { notices.viewing(it) }
    /** The phone's calls, likewise. */
    var calls: PhoneCalls = NoCalls
    /** The phone's audio rooms, likewise. */
    var rooms: PhoneRooms = NoRooms
    /** The room's screen is put away and its bar shows. */
    var roomShrunk by mutableStateOf(false)
    /** What the web-view app left on the phone, where there was one. */
    var upgrade: CarryOver? = null

    /** Takes over the web-view app's sign-in, before anything asks whether this phone is signed in (ACC-35, PLT-54). Blocks. */
    fun carryOver() {
        upgrade?.run()
    }

    /** The chat's row as the phone last kept the list, for what runs with no screen. */
    fun keptRow(chat: String): Conversation? = keptRows().find(chat)

    /** The list as the phone last kept it; empty where it has none. */
    fun keptRows(): List<Conversation> {
        val list = account.keptMe()?.let { chats.keptList(it.id) } ?: return emptyList()
        val rows = try { JSONArray(list) } catch (_: JSONException) { return emptyList() }
        return (0 until rows.length()).mapNotNull { at -> rows.optJSONObject(at)?.let(Conversation::of) }
    }

    /** Whether what [me] sends to [chat] now makes a group's keys (E2E-107). */
    fun begins(me: String, chat: Conversation?): Boolean =
        beginsKeys(chat, client.kept()?.limits?.get("encryption") == true) { e2e?.holds(me) == true }

    init {
        // Nothing readable goes up to an encrypted chat (E2E-38): each upload asks first.
        val readable = ReadableWords(kept, { client.kept()?.let { it.limits["encryption"] == true } }, ::keptRow, { http.get(it) })
        tray.judge = { chat -> readable.judge(chat).orSealedBy { account.keptMe()?.let { begins(it.id, keptRow(chat)) } == true } }
        tray.picture = { bytes, name -> preparePicture(bytes, name, client.kept()?.limits.orEmpty()) }
        tray.media = { file, name, still -> prepareMedia(file, name, still, client.kept()?.limits.orEmpty(), videos::facts) }
        // The server takes a sealed file only where there are keys: a group's are made now, if this is the first thing said.
        tray.seals = { owner, chat ->
            val row = keptRow(chat)
            val phone = e2e
            when {
                row == null -> "network"
                phone == null -> "chat_encrypted"
                // A group's keys may have just been made: nothing readable goes there from now on.
                else -> phone.ready(owner, chat, row.group).also { if (it == null && row.group) readable.sealed(chat) }
            }
        }
        // With the rest of what the person had here go their keys (E2E-15).
        account.onWiped = {
            closeChats()
            pictures.forget()
            attachments.forget()
            tray.clear()
            player.stop()
            voice.clear()
            stickers.forget()
            media.clear()
            seen.forget()
            recents.forget()
            notices.wipe()
            calls.end()
            rooms.leave()
            e2e?.forget()
            keys?.wipe()
            keyScreens.clear()
            kept.keysPutOff = null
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
            val chats = LocalCopies(context, seal = phoneOutboxSeal())
            val web = AndroidWebViewData(context)
            val account = Account(http, cookies, kept, web, codes, chats)
            val gom = Gom(origin.removeSuffix("/"), http, kept, account, chats, phoneKeys(context))
            gom.upgrade = CarryOver(gom.origin, web, cookies, http, kept)
            val app = context.applicationContext
            gom.tray.kick = { scheduleUploads(app) }
            gom.stickers.bundled = { code -> app.assets.open("stickers/$code.webp") }
            gom.shortcuts = PhoneShortcuts(app) { gom.pictures.sharp(it) }
            gom.player.speaker = { AndroidSpeaker(app) }
            gom.voice.mic = AndroidMic(app, Lists.VOICE_RATE)
            val networks = app.getSystemService(ConnectivityManager::class.java)
            gom.attachments.unmetered = { !networks.isActiveNetworkMetered }
            return gom
        }
    }
}
