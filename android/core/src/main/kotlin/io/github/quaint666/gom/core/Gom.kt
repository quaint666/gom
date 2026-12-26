package io.github.quaint666.gom.core

import android.content.Context
import android.os.Build
import io.github.quaint666.gom.core.notify.NoNotices
import io.github.quaint666.gom.core.notify.PhoneNotices

/** One Gom server as this phone holds it: the requests, what is kept and the account. One for the whole app. */
class Gom(val origin: String, val http: GomHttp, val kept: Kept, val account: Account, val chats: PhoneStore) {
    val client = ClientAddress(http, kept)
    val doors = Doors(http, account)
    val pictures = Pictures(http)
    /** The phone's notifications, as the app around the screens has them. */
    var notices: PhoneNotices = NoNotices
    /** What the web-view app left on the phone, where there was one. */
    var upgrade: CarryOver? = null

    /** Takes over the web-view app's sign-in, before anything asks whether this phone is signed in (ACC-35, PLT-54). Blocks. */
    fun carryOver() {
        upgrade?.run()
    }

    init {
        account.onWiped = {
            pictures.forget()
            notices.wipe()
        }
    }

    companion object {
        fun on(context: Context, origin: String, release: String): Gom {
            val cookies = phoneCookieStore(context)
            val kept = Kept(context.noBackupFilesDir)
            val http = GomHttp(origin, release, Build.VERSION.RELEASE, cookies)
            val codes = phoneBackupCodes(context)
            val chats = LocalCopies(context)
            val web = AndroidWebViewData(context)
            val account = Account(http, cookies, kept, web, codes, chats)
            return Gom(origin.removeSuffix("/"), http, kept, account, chats).also {
                it.upgrade = CarryOver(it.origin, web, cookies, http, kept)
            }
        }
    }
}
