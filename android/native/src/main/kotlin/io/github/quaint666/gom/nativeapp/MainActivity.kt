package io.github.quaint666.gom.nativeapp

import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import io.github.quaint666.gom.core.playStore
import io.github.quaint666.gom.core.screens.GomScreens

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        val gom = (application as NativeApp).gom
        setContent {
            GomScreens(gom, browse = ::browse, update = { start(playStore(packageName.removeSuffix(".next"))) })
        }
    }

    private fun browse(address: Uri) {
        if (address.scheme == "https" || address.scheme == "mailto") start(Intent(Intent.ACTION_VIEW, address))
    }

    /** A phone with nothing that opens it: nothing happens. */
    private fun start(intent: Intent) {
        try {
            startActivity(intent)
        } catch (_: ActivityNotFoundException) {
        }
    }
}
