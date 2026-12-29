package io.github.quaint666.gom.calls

import android.Manifest
import android.app.KeyguardManager
import android.app.PictureInPictureParams
import android.app.RemoteAction
import android.content.Context
import android.content.Intent
import android.content.pm.ActivityInfo
import android.content.res.Configuration
import android.graphics.Rect
import android.graphics.drawable.Icon
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Bundle
import android.util.Rational
import android.view.WindowManager
import androidx.compose.foundation.LocalIndication
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.graphics.Color
import io.github.quaint666.gom.shared.Press
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.lifecycleScope
import io.github.quaint666.gom.Notices
import kotlinx.coroutines.launch

/**
 * The call screen (mockups 21 to 28), over the lock screen when a call rings. It only shows the call the service runs and passes the
 * buttons to it; leaving it (the down arrow, Back) leaves the call going, with its notification to come back by. Answering asks for
 * the microphone first when Android has not been asked yet, as a browser would.
 */
class CallActivity : ComponentActivity() {
    private var locked by mutableStateOf(false)
    /** Opened by calling: who is being called, shown as "Calling…" until the service has the call (else "no call" looks like ringing). */
    private var dialling by mutableStateOf<String?>(null)
    /** What waits for the microphone question's answer: answering, or calling back. */
    private var afterMic: (() -> Unit)? = null

    /** The floating picture-in-picture window. */
    private var floating by mutableStateOf(false)
    private var afterCamera: ((Boolean) -> Unit)? = null

    /** Gom's own question before Android's, open (before Android 15). */
    private var warning by mutableStateOf(false)
    /** The "listen with" sheet is open. */
    private var choosing by mutableStateOf(false)
    /** Android's screen question is open: leaving the screen for it must not float the call. */
    private var asking = false

    private val askScreen = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        asking = false
        val grant = result.data
        // Given, the floating settings wait for the share to show in the view; refused, they go back at once.
        if (result.resultCode == RESULT_OK && grant != null) CallService.share(this, grant)
        else CallService.view.value?.let { setPictureInPictureParams(floatingParams(it)) }
    }

    private val askCamera = registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        val then = afterCamera
        afterCamera = null
        if (!granted) android.widget.Toast.makeText(this, R.string.call_need_camera, android.widget.Toast.LENGTH_LONG).show()
        then?.invoke(granted)
    }

    private val askMicrophone = registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        val then = afterMic
        afterMic = null
        if (granted) then?.invoke()
        else {
            if (CallService.view.value?.phase == Phase.INCOMING) CallService.hangUp(this)
            android.widget.Toast.makeText(this, R.string.call_need_mic, android.widget.Toast.LENGTH_LONG).show()
            if (!CallService.running) finish()   // a call asked for by [calling] that does not start
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                when (backDoes(warning, choosing)) {
                    Back.CLOSE_WARNING -> warning = false
                    Back.CLOSE_SHEET -> choosing = false
                    Back.MINIMISE -> minimise()
                }
            }
        })
        val act = CallActions(
            answer = { answer() },
            hangUp = { CallService.hangUp(this) },
            mute = { CallService.mute(this, it) },
            route = { CallService.route(this, it.id) },
            minimise = ::minimise,
            close = { CallService.close(this); finish() },
            callBack = ::callBack,
            message = { openChat(); CallService.close(this) },
            camera = ::camera,
            flip = { CallService.flip(this) },
            turn = ::turn,
            share = ::share,
            stopShare = { CallService.stopShare(this) },
        )
        setContent {
            val view by CallService.view.collectAsState()
            val routes by CallService.sound.collectAsState()
            val hidden by CallService.lockedTitle.collectAsState()
            val shown = view ?: dialling?.let { CallView(null, "", Peer(it), mine = true, phase = Phase.OUTGOING) }
            val pictures by VideoFeeds.pictures.collectAsState()
            CompositionLocalProvider(LocalIndication provides Press(Color.Gray)) {
                CallScreen(shown, routes, locked, hidden, act, choosing, pictures, floating) { choosing = it }
                if (warning && !floating) ShareWarning(onCancel = { warning = false }, onContinue = { warning = false; askForScreen() })
            }
        }
        // The screen closes once the call it showed is over and its ending has been shown.
        lifecycleScope.launch {
            var seen = false
            CallService.view.collect { v ->
                if (v != null) { seen = true; setPictureInPictureParams(floatingParams(v)) } else if (seen) finish()
                if (v?.turnable != true) letTurnGo()
                if (v?.keepsScreenOn == true) window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                else window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                if (v?.shareable != true) warning = false
            }
        }
        lifecycleScope.launch {
            VideoFeeds.pictures.collect { CallService.view.value?.let { setPictureInPictureParams(floatingParams(it)) } }
        }
        handle(intent, fresh = savedInstanceState == null)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handle(intent)
    }

    override fun onResume() {
        super.onResume()
        locked = getSystemService(KeyguardManager::class.java).isKeyguardLocked
        if (!CallService.running && dialling == null) finish()   // the call ended while the screen was away
    }

    /** [fresh]: not a screen made again, which would call a second time. */
    private fun handle(intent: Intent?, fresh: Boolean = true) {
        dialling = null
        if (intent == null) return
        if (intent.action == ANSWER) answer()
        val asked = intent.action == CALL && fresh
        if (asked || intent.action == DIALLING) dialling = intent.getStringExtra(EXTRA_NAME).orEmpty()
        if (asked) place(intent.getStringExtra(EXTRA_CONVERSATION).orEmpty(), dialling.orEmpty(), intent.getStringExtra(EXTRA_AVATAR),
            intent.getBooleanExtra(EXTRA_VIDEO, false))
    }

    private fun withMic(then: () -> Unit) {
        if (CallService.hasMic(this)) then()
        else { afterMic = then; askMicrophone.launch(Manifest.permission.RECORD_AUDIO) }
    }

    /** The ended call's "Call back": a new call in its place. */
    private fun callBack() {
        val v = CallService.view.value ?: return
        place(v.conversation, v.peer.name, v.peer.avatar, v.videoCall)
    }

    /** Calls, asking for the microphone, and for a video call the camera, first. */
    private fun place(conversation: String, name: String, avatar: String?, video: Boolean) = withMic {
        callingBack(video, CallService.hasCamera(this), askCamera = { then ->
            afterCamera = { then() }
            askCamera.launch(Manifest.permission.CAMERA)
        }, dial = { CallService.dial(this, conversation, name, avatar, video) })
    }

    /** Answers, asking for what the call needs first; a refused camera answers with voice. */
    private fun answer() = withMic {
        val v = CallService.view.value
        if (v?.camera == true && !CallService.hasCamera(this)) {
            afterCamera = { granted ->
                if (!granted) CallService.camera(this, false)
                CallService.answer(this)
            }
            askCamera.launch(Manifest.permission.CAMERA)
        } else CallService.answer(this)
    }

    private fun camera(on: Boolean) {
        if (CallService.view.value?.video == false) {
            android.widget.Toast.makeText(this, R.string.call_no_video, android.widget.Toast.LENGTH_LONG).show()
        } else if (on && !CallService.hasCamera(this)) {
            afterCamera = { granted -> if (granted) CallService.camera(this, true) }
            askCamera.launch(Manifest.permission.CAMERA)
        } else CallService.camera(this, on)
    }

    /** "Share": Gom's warning where Android hides nothing from a viewer, then Android's own question; or why it cannot be done. */
    private fun share() {
        val v = CallService.view.value ?: return
        if (!v.shareable) {
            val why = when {
                v.peerScreen -> getString(R.string.call_screen_taken, v.peer.name)
                v.screenPossible == false -> noScreen(v)
                else -> getString(R.string.call_share_not_yet)
            }
            android.widget.Toast.makeText(this, why, android.widget.Toast.LENGTH_LONG).show()
        } else if (warnsBeforeSharing(Build.VERSION.SDK_INT)) warning = true
        else askForScreen()
    }

    private fun noScreen(v: CallView) = if (v.mine) getString(R.string.call_no_screen, v.peer.name) else getString(R.string.call_no_screen_here)

    /** Android's question: one app or the whole screen, asked every time. */
    private fun askForScreen() {
        asking = true
        CallService.view.value?.let { setPictureInPictureParams(floatingParams(it)) }
        askScreen.launch(getSystemService(MediaProjectionManager::class.java).createScreenCaptureIntent())
    }

    /** The button's turn of the screen for their shared screen: it holds also when the phone's rotation is locked. */
    private fun turn(sideways: Boolean) {
        requestedOrientation = if (sideways) ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE else ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT
    }

    /** The screen goes back to following the phone: their screen has gone, or the call is minimised or over. */
    private fun letTurnGo() {
        if (requestedOrientation != ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED) requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
    }

    /** A call with a picture floats when the screen is left (the home gesture too); it carries a mute and an end button. */
    private fun floatingParams(v: CallView): PictureInPictureParams {
        val going = v.phase in setOf(Phase.OUTGOING, Phase.CONNECTING, Phase.ACTIVE)
        val mute = if (v.muted) R.drawable.ic_pip_mic_off else R.drawable.ic_pip_mic
        return PictureInPictureParams.Builder()
            .setAutoEnterEnabled(going && v.floats && !asking)
            .setAspectRatio(if (floatingWide(v)) Rational(16, 9) else Rational(9, 16))
            // What shrinks into the window: the whole screen.
            .setSourceRectHint(Rect().also { window.decorView.getGlobalVisibleRect(it) })
            .setActions(listOf(
                RemoteAction(Icon.createWithResource(this, mute), getString(R.string.call_mute), getString(R.string.call_mute), CallService.muteButton(this, !v.muted)),
                RemoteAction(Icon.createWithResource(this, R.drawable.ic_pip_end), getString(R.string.call_end), getString(R.string.call_end), CallService.hangUpButton(this)),
            ))
            .build()
    }

    /** The shape of what the window shows: their screen, else their picture, else yours. */
    private fun floatingWide(v: CallView) = VideoFeeds.pictures.value.let {
        if (v.peerScreen && it.screen != null) it.screenWide else if (v.peerCamera && it.theirs != null) it.theirsWide else it.mineWide
    }

    override fun onPictureInPictureModeChanged(isInPictureInPictureMode: Boolean, newConfig: Configuration) {
        super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig)
        floating = isInPictureInPictureMode
        if (isInPictureInPictureMode) letTurnGo()   // the home gesture minimises too
    }

    override fun onStart() {
        super.onStart()
        CallService.pause(this, false)
    }

    /** Back to the app, on the chat with them; the call goes on, floating when it has a picture. A call that has ended is closed. */
    private fun minimise() {
        letTurnGo()
        val v = CallService.view.value
        if (v != null && v.phase != Phase.ENDED && v.floats && enterPictureInPictureMode(floatingParams(v))) { openChat(); return }
        openChat()
        if (CallService.view.value?.phase == Phase.ENDED) CallService.close(this)
        finish()
    }

    override fun onStop() {
        super.onStop()
        // Not on screen and not floating (the screen off, the floating window closed): nothing is filmed until it is back.
        if (!isChangingConfigurations) CallService.pause(this, true)
        // Left some other way (Home, another app): an ending nobody looks at is closed, so no call stays behind.
        if (!isChangingConfigurations && CallService.view.value?.phase == Phase.ENDED) CallService.close(this)
    }

    private fun openChat() {
        val conversation = CallService.view.value?.conversation ?: return
        // As a tapped notification of that chat opens it.
        startActivity(Notices.host.open(this, "/c/$conversation"))
    }

    companion object {
        /** Open to answer (the ringing notification's button). */
        const val ANSWER = "io.github.quaint666.gom.call.SCREEN_ANSWER"
        /** Open as a call starts from here, with [EXTRA_NAME], the one called. */
        const val DIALLING = "io.github.quaint666.gom.call.SCREEN_DIALLING"
        const val EXTRA_NAME = "name"
        private const val CALL = "io.github.quaint666.gom.call.SCREEN_CALL"
        private const val EXTRA_CONVERSATION = "conversation"
        private const val EXTRA_AVATAR = "avatar"
        private const val EXTRA_VIDEO = "video"

        /**
         * The screen that places a call for a screen of the app that has no microphone question of its own: it asks for the
         * microphone, then dials.
         */
        fun calling(context: Context, conversation: String, name: String, avatar: String?, video: Boolean): Intent =
            Intent(context, CallActivity::class.java).setAction(CALL).putExtra(EXTRA_CONVERSATION, conversation)
                .putExtra(EXTRA_NAME, name).putExtra(EXTRA_AVATAR, avatar).putExtra(EXTRA_VIDEO, video)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    }
}
