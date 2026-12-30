package io.github.quaint666.gom.calls

import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts

/**
 * Asks Android for this phone's screen, for a room, over whatever is on screen: before Android 15 Gom says first what a viewer
 * would see (THR-26). The answer goes to [RoomService]; this is gone at once either way.
 */
class RoomShareActivity : ComponentActivity() {
    private val askScreen = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { answer ->
        if (answer.resultCode == RESULT_OK) answer.data?.let { RoomService.share(this, it) }
        finish()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (savedInstanceState != null) return   // asked already, the answer is on its way
        if (warnsBeforeSharing(Build.VERSION.SDK_INT)) setContent { ShareWarning(onCancel = ::finish, onContinue = ::ask) } else ask()
    }

    private fun ask() = askScreen.launch(getSystemService(MediaProjectionManager::class.java).createScreenCaptureIntent())
}
