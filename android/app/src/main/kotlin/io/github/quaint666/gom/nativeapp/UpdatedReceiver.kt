package io.github.quaint666.gom.nativeapp

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import io.github.quaint666.gom.Registration
import kotlin.concurrent.thread

/**
 * The app has just been updated (PLT-54): the web-view app's sign-in is taken over while nobody is waiting, and a phone that had
 * notifications on registers again, which tells the server should its push address have changed.
 */
class UpdatedReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_MY_PACKAGE_REPLACED) return
        val app = context.applicationContext as NativeApp
        val pending = goAsync()
        thread {
            try {
                app.gom.carryOver()
                // What another app had shared into the web-view app, waiting for a conversation that can no longer be chosen.
                app.cacheDir.resolve("shares").deleteRecursively()
                if (app.gom.account.signedIn && Registration.fid(app) != null) Registration.register(app) {}
            } finally {
                pending.finish()
            }
        }
    }
}
