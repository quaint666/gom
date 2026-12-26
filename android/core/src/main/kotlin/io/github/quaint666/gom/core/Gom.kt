package io.github.quaint666.gom.core

import android.content.Context
import android.os.Build
import io.github.quaint666.gom.core.e2e.PhoneKeys

/** One Gom server as this phone holds it: the requests, what is kept and the account. One for the whole app. */
class Gom(val origin: String, val http: GomHttp, val kept: Kept, val account: Account, val chats: PhoneStore,
    val keys: PhoneKeys? = null) {
    val client = ClientAddress(http, kept)
    val doors = Doors(http, account)
    val pictures = Pictures(http)

    init {
        // With the rest of what the person had here go their keys (E2E-15).
        account.onWiped = {
            pictures.forget()
            keys?.wipe()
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
            return Gom(origin.removeSuffix("/"), http, kept, account, chats, phoneKeys(context))
        }
    }
}
