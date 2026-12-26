package io.github.quaint666.gom

import android.Manifest
import android.annotation.SuppressLint
import android.app.DownloadManager
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.PackageManager
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.view.View
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.PermissionRequest
import android.webkit.RenderProcessGoneDetail
import android.webkit.MimeTypeMap
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.IntentCompat
import androidx.core.net.toUri
import androidx.core.view.ContentInfoCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.core.view.updateLayoutParams
import androidx.core.view.updatePadding
import io.github.quaint666.gom.calls.CallService
import io.github.quaint666.gom.calls.R as CallsR
import io.github.quaint666.gom.calls.Readiness
import java.io.FileInputStream
import java.io.IOException
import java.util.concurrent.Executors

/**
 * Gom in a web view, and only Gom (docs/voice-calls.md, decision 31): its own pages load inside, every other address opens in
 * the browser. Around it, what a browser would give the page: picking files, downloads, full-screen video, the back button, and
 * the system bars in the page's colours. Notifications go through [Bridge] and [Registration].
 */
class MainActivity : ComponentActivity() {
    private val origins = GomApp.origins
    private val shares get() = GomApp.shares
    /** Copies what another app shared, one share at a time, off the main thread (a video is large). */
    private val copier = Executors.newSingleThreadExecutor()
    /** The open page has said it can take a share (it is the chat page, drawn); false for a page that has not, and for a page being left. */
    private var pageReady = false
    private lateinit var root: FrameLayout
    private lateinit var top: View
    private lateinit var web: GomWebView
    private lateinit var bridge: Bridge
    private lateinit var offline: OfflineScreen
    private var picking: ValueCallback<Array<Uri>>? = null
    private var fullScreen: View? = null

    /** The largest picture the open page's server takes (its hello says); 0 until then, and no picture is taken. */
    private var imageBytes = 0L

    private val pick = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        val data = result.data
        val clips = data?.clipData
        val chosen = when {
            result.resultCode != RESULT_OK -> null
            clips != null -> Array(clips.itemCount) { clips.getItemAt(it).uri }
            else -> WebChromeClient.FileChooserParams.parseResult(result.resultCode, data)
        }
        picking?.onReceiveValue(chosen)   // always answered, or the page's file input stops working
        picking = null
    }

    /** A call the page asked for, waiting for Android's microphone question. */
    private var dialling: FromPage.Call? = null

    /** A video call goes ahead as voice when the camera is refused: the call screen says so. */
    private val askCamera = registerForActivityResult(ActivityResultContracts.RequestPermission()) {
        val call = dialling
        dialling = null
        if (call != null) CallService.dial(this, call.conversation, call.name, call.avatar, call.video)
    }

    private val askMicrophone = registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        val call = dialling
        dialling = null
        if (granted && call != null) call(call)
        // Refused (or refused for good, when Android no longer asks): said, as the page says it in a browser.
        else if (call != null) android.widget.Toast.makeText(this, CallsR.string.call_need_mic, android.widget.Toast.LENGTH_LONG).show()
    }

    /** The page's request for the microphone (a voice message), waiting for Android's question. */
    private var micRequest: PermissionRequest? = null

    private val askMicForPage = registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        val request = micRequest
        micRequest = null
        if (granted) request?.grant(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE)) else request?.deny()
    }

    /** The page's request for the camera (scanning a linking code), waiting for Android's question. */
    private var cameraRequest: PermissionRequest? = null

    private val askCameraForPage = registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        val request = cameraRequest
        cameraRequest = null
        if (granted) request?.grant(arrayOf(PermissionRequest.RESOURCE_VIDEO_CAPTURE)) else request?.deny()
    }

    private val askNotifications = registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        Registration.markAsked(this)
        if (granted) register() else bridge.send(ToPage.denied)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        if (!origins.configured) {
            // A build made without gom.<flavour>.baseUrl: say so rather than show an empty page.
            setContentView(TextView(this).apply { setText(R.string.not_configured); setPadding(48, 160, 48, 48) })
            return
        }
        root = FrameLayout(this)
        top = View(this)
        web = GomWebView(this).apply { onImage = { content -> keyboardImage(content) } }
        root.addView(web, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        root.addView(top, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0))
        offline = OfflineScreen(this, tryAgain = { reloadPage() }, hasNetwork = { hasNetwork() })
        root.addView(offline.view, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        setContentView(root)
        paint(getColor(CallsR.color.gom), getColor(CallsR.color.page))

        // The page sits between the system bars and above the keyboard; the strip under the status bar takes the page's colour.
        ViewCompat.setOnApplyWindowInsetsListener(root) { _, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
            val keyboard = insets.getInsets(WindowInsetsCompat.Type.ime())
            top.updateLayoutParams { height = bars.top }
            root.updatePadding(left = bars.left, right = bars.right, bottom = maxOf(bars.bottom, keyboard.bottom))
            web.updateLayoutParams<FrameLayout.LayoutParams> { topMargin = bars.top }
            WindowInsetsCompat.CONSUMED
        }

        setUp()
        bridge = Bridge(origins) { message, from -> onPage(message, from) }
        bridge.attach(web)
        Registration.listener = { fid -> bridge.send(ToPage.fid(fid)) }

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                when {
                    fullScreen != null -> web.webChromeClient?.onHideCustomView()
                    web.canGoBack() -> web.goBack()
                    else -> { isEnabled = false; onBackPressedDispatcher.onBackPressed() }
                }
            }
        })

        if (savedInstanceState == null) takeShare(intent)
        if (savedInstanceState == null || web.restoreState(savedInstanceState) == null) web.loadUrl(start(intent))
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        if (!origins.configured) return
        takeShare(intent)
        if (isShare(intent)) pageReady = false   // the page about to load is the one that is told
        if (loadsAgain(isShare(intent), intent.data?.toString())) web.loadUrl(start(intent))
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        if (origins.configured) web.saveState(outState)
    }

    override fun onResume() {
        super.onResume()
        if (!origins.configured) return
        offline.resume()   // a screen that was showing tries again, from the first step
        shares.sweep()   // a shared copy past its time does not wait for something to ask for it
        // What could stop calls ringing here, said once each (calls/Readiness.kt).
        Readiness.next(this)?.let { Readiness.show(this, it) }
    }

    /** Loads the page again: the one that failed, or the start page when nothing had loaded. */
    private fun reloadPage() { if (web.url == null) web.loadUrl(origins.page(null)) else web.reload() }

    /** Whether the phone has a network that is meant to reach the internet (one without internet still has it: that is "the server is away"). */
    private fun hasNetwork(): Boolean {
        val connectivity = getSystemService(ConnectivityManager::class.java) ?: return true
        return connectivity.getNetworkCapabilities(connectivity.activeNetwork)?.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) == true
    }

    override fun onPause() {
        super.onPause()
        if (origins.configured) offline.pause()   // nothing counts down in the background
        Notices.viewing = null   // the window is not being looked at: every message is announced (the page says so again when it is back)
        CookieManager.getInstance().flush()   // the session is kept even if Android stops the app now
    }

    /** The network came back: a showing "can't reach Gom" screen tries at once, as the browser's offline page does (`offline.js`). */
    private val network = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) {
            runOnUiThread { offline.networkBack() }
        }
    }

    override fun onStart() {
        super.onStart()
        if (origins.configured) getSystemService(ConnectivityManager::class.java)?.registerDefaultNetworkCallback(network)
    }

    override fun onStop() {
        if (origins.configured) {
            try { getSystemService(ConnectivityManager::class.java)?.unregisterNetworkCallback(network) } catch (_: IllegalArgumentException) { /* it was never registered */ }
        }
        super.onStop()
    }

    override fun onDestroy() {
        if (origins.configured) {
            Registration.listener = null
            copier.shutdown()
            web.destroy()
        }
        super.onDestroy()
    }

    private fun isShare(intent: Intent?): Boolean = intent?.action == Intent.ACTION_SEND || intent?.action == Intent.ACTION_SEND_MULTIPLE

    /**
     * Another app's "Share" chose Gom: its words and files are copied, then offered to the page (which asks which conversation).
     * The page that takes it is the start page, loaded by the caller; a signed-out person signs in first, and it is offered then.
     */
    private fun takeShare(intent: Intent?) {
        if (intent == null || !isShare(intent) || !origins.configured) return
        // Opened again from the recent apps, Android hands back the old intent, whose files can no longer be read: it is not a new share.
        if (intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) return
        val words = intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString().orEmpty()
        val uris = if (intent.action == Intent.ACTION_SEND) listOfNotNull(IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri::class.java))
            else IntentCompat.getParcelableArrayListExtra(intent, Intent.EXTRA_STREAM, Uri::class.java).orEmpty()
        val clip = intent.clipData
        val named = uris.ifEmpty { if (clip == null) emptyList() else List(clip.itemCount) { clip.getItemAt(it).uri }.filterNotNull() }
        val streams = named.filter { mayShare(it.scheme, it.authority, packageName) }
        val kind = intent.type?.takeIf { !it.endsWith("/*") }
        copier.execute {
            val sources = streams.map { uri -> ShareSource(nameOf(uri), contentResolver.getType(uri) ?: kind ?: "application/octet-stream") { contentResolver.openInputStream(uri) } }
            val received = shares.receive(words, sources)
            runOnUiThread {
                if (isDestroyed) return@runOnUiThread
                val said = if (!received.kept) getString(R.string.share_nothing)
                    else if (received.leftOut > 0) getString(R.string.share_left_out, received.leftOut) else null
                if (said != null) android.widget.Toast.makeText(this, said, android.widget.Toast.LENGTH_LONG).show()
                if (received.kept) offerShare()
            }
        }
    }

    /** What the sending app calls the file (Android's own column), else the last part of its address. */
    private fun nameOf(uri: Uri): String {
        val named = try {
            contentResolver.query(uri, arrayOf(android.provider.OpenableColumns.DISPLAY_NAME), null, null, null)?.use { if (it.moveToFirst()) it.getString(0) else null }
        } catch (_: RuntimeException) { null }
        return named?.takeIf { it.isNotBlank() } ?: uri.lastPathSegment?.substringAfterLast('/')?.takeIf { it.isNotBlank() } ?: "file"
    }

    /** Tells the open page what was shared, once the page has said it can take it. */
    private fun offerShare() {
        if (pageReady) shares.pending()?.let { bridge.send(it) }
    }

    /** Where a notification's tap points, when it is Gom's; else the start page. */
    private fun start(intent: Intent?): String {
        val asked = intent?.data?.toString()
        return if (asked != null && origins.isGom(asked)) asked else origins.page(null)
    }

    @SuppressLint("SetJavaScriptEnabled")   // Gom is a JavaScript app; only its own origin loads, and the bridge is origin-bound
    private fun setUp() {
        web.defaultFocusHighlightEnabled = false   // no blue outline on a touch: the page draws its own focus ring
        web.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            mediaPlaybackRequiresUserGesture = true
            setSupportMultipleWindows(false)
            userAgentString = "$userAgentString GomAndroid"   // the server names this sign-in "Gom app on Android"
        }
        CookieManager.getInstance().setAcceptCookie(true)
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, false)

        web.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val url = request.url.toString()
                if (origins.loadsInside(url)) return false
                outside(request.url)
                return true
            }

            // What another app shared is read from the app's copy, at an address only the app answers; nothing else is answered here.
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
                val token = origins.shareToken(request.url.toString()) ?: return null
                val item = if (request.method == "GET") shares.open(token) else null
                val stream = try { item?.let { FileInputStream(it.file) } } catch (_: IOException) { null }
                if (item == null || stream == null) return WebResourceResponse("text/plain", "utf-8", 404, "Not Found", mapOf("Cache-Control" to "no-store"), java.io.ByteArrayInputStream(ByteArray(0)))
                return WebResourceResponse(item.type, null, 200, "OK",
                    mapOf("Cache-Control" to "no-store", "Content-Length" to item.file.length().toString()), stream)
            }

            // Gom could not be reached (no network, the server away): the app's own words and a retry, not the web view's error page.
            override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                if (request.isForMainFrame && !OfflineRules.isPrefetch(request.requestHeaders)) offline.failed()
            }

            // A proxy answered for the server: Cloudflare says 530 with its tunnel down, 502 with the app down. That is a page that came in,
            // not an error to the web view, so it is told apart here by the status (any other status is the page's own to show).
            override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, errorResponse: WebResourceResponse) {
                if (request.isForMainFrame && !OfflineRules.isPrefetch(request.requestHeaders) && OfflineRules.isAway(errorResponse.statusCode)) offline.failed()
            }

            // A load that ends without having failed takes the screen away (the web view says "finished" for a page that failed too).
            override fun onPageFinished(view: WebView, url: String?) { offline.loadFinished() }

            // The page's renderer died (Android reclaimed it): start again rather than let the app close.
            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                recreate()
                return true
            }
        }

        web.webChromeClient = object : WebChromeClient() {
            // The page asks for the microphone (to record a voice message) or the camera (to scan a linking code): granted only to
            // Gom's own pages, one at a time, and after Android's own question, as a browser asks; anything else is refused.
            override fun onPermissionRequest(request: PermissionRequest) {
                if (origins.mayUseCamera(request.origin.toString(), request.resources.toList())) {
                    if (CallService.hasCamera(this@MainActivity)) { request.grant(arrayOf(PermissionRequest.RESOURCE_VIDEO_CAPTURE)); return }
                    cameraRequest?.deny()
                    cameraRequest = request
                    askCameraForPage.launch(Manifest.permission.CAMERA)
                    return
                }
                if (!origins.mayUseMicrophone(request.origin.toString(), request.resources.toList())) { request.deny(); return }
                if (CallService.hasMic(this@MainActivity)) { request.grant(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE)); return }
                micRequest?.deny()
                micRequest = request
                askMicForPage.launch(Manifest.permission.RECORD_AUDIO)
            }

            override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
                picking?.onReceiveValue(null)
                picking = callback
                val intent = params.createIntent()
                if (params.mode == FileChooserParams.MODE_OPEN_MULTIPLE) intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
                return try { pick.launch(intent); true } catch (_: ActivityNotFoundException) { picking = null; false }
            }

            // A video's own full-screen button.
            override fun onShowCustomView(view: View, callback: CustomViewCallback) {
                fullScreen?.let { onHideCustomView() }
                fullScreen = view
                (window.decorView as ViewGroup).addView(view, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
                WindowCompat.getInsetsController(window, view).apply {
                    systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                    hide(WindowInsetsCompat.Type.systemBars())
                }
            }

            override fun onHideCustomView() {
                val view = fullScreen ?: return
                (window.decorView as ViewGroup).removeView(view)
                fullScreen = null
                WindowCompat.getInsetsController(window, root).show(WindowInsetsCompat.Type.systemBars())
            }
        }

        // A file from Gom is saved by Android's download manager, with the session, into Downloads.
        web.setDownloadListener { url, userAgent, disposition, mime, _ ->
            if (!origins.isGom(url)) { outside(url.toUri()); return@setDownloadListener }
            val name = downloadName(disposition, url)
            val type = downloadType(name, mime) { MimeTypeMap.getSingleton().getMimeTypeFromExtension(it) }
            val request = DownloadManager.Request(url.toUri())
                .addRequestHeader("User-Agent", userAgent)
                .setMimeType(type)
                .setTitle(name)
                .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                .setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name)
            // The sign-in and the app's release, as on the app's other requests; [url] is Gom's own, checked above.
            GomApp.http.headers().forEach { (header, value) -> request.addRequestHeader(header, value) }
            getSystemService(DownloadManager::class.java).enqueue(request)
        }
    }

    private fun outside(uri: Uri) {
        try { startActivity(Intent(Intent.ACTION_VIEW, uri)) } catch (_: ActivityNotFoundException) { /* nothing on the phone opens it */ }
    }

    private fun onPage(message: FromPage, from: Bridge) {
        when (message) {
            is FromPage.Hello -> {
                pageReady = false   // a page that is new says hello again, and says ready when it can take a share
                imageBytes = message.images
                // Calls ring by FCM, so a build without it takes none.
                from.send(ToPage.hello(appVersion(), GomApp.push, permission(), Registration.fid(this), calls = CallService.AVAILABLE && GomApp.push))
            }
            FromPage.Enable -> enable()
            FromPage.Disable -> Registration.unregister(this)
            FromPage.ShareReady -> { pageReady = true; offerShare() }
            FromPage.ShareDone -> shares.drop()
            is FromPage.Clear -> Notices.clear(this, message.conversation, message.read)
            is FromPage.Viewing -> Notices.viewing = message.conversation
            is FromPage.Theme -> paint(message.bar ?: getColor(CallsR.color.gom), message.page ?: getColor(CallsR.color.page))
            is FromPage.Call -> call(message)
        }
    }

    /**
     * As the browser asks: Android's question first, then FCM. Android 12 has no question (notifications are on unless the person
     * turned them off in its settings), so there only that switch counts.
     */
    private fun enable() {
        when {
            !GomApp.push -> bridge.send(ToPage.failed)
            NotificationManagerCompat.from(this).areNotificationsEnabled() -> register()
            Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU -> bridge.send(ToPage.denied)
            checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED -> register()
            else -> askNotifications.launch(Manifest.permission.POST_NOTIFICATIONS)
        }
    }

    /** The page's call button: Android's microphone question first, as a browser asks before a call. */
    private fun call(call: FromPage.Call) {
        if (!CallService.AVAILABLE) return
        if (!CallService.hasMic(this)) { dialling = call; askMicrophone.launch(Manifest.permission.RECORD_AUDIO) }
        else if (call.video && !CallService.hasCamera(this)) { dialling = call; askCamera.launch(Manifest.permission.CAMERA) }
        else CallService.dial(this, call.conversation, call.name, call.avatar, call.video)
    }

    private fun register() = Registration.register(this) { fid -> bridge.send(if (fid != null) ToPage.enabled(fid) else ToPage.failed) }

    /** Android's answer, in the browser's words: a "no" after the question was asked is "denied", as a browser's block is. */
    private fun permission(): String = when {
        NotificationManagerCompat.from(this).areNotificationsEnabled() -> "granted"
        Registration.asked(this) || Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU -> "denied"
        else -> "default"
    }

    private fun appVersion(): String = packageManager.getPackageInfo(packageName, 0).versionName.orEmpty()

    /**
     * A picture the keyboard committed (Gboard's GIF button): read at once, while Android lets the app read it, and sent to the
     * page, which takes it as a paste. Larger than the server takes, or of another kind, it is not taken.
     */
    private fun keyboardImage(content: ContentInfoCompat): Boolean {
        if (imageBytes <= 0) return false
        val clip = content.clip
        var sent = false
        for (i in 0 until clip.itemCount) {
            val uri = clip.getItemAt(i).uri ?: continue
            val type = contentResolver.getType(uri) ?: clip.description.getMimeType(0)
            val bytes = try {
                contentResolver.openInputStream(uri)?.use { readAtMost(it, imageBytes) }
            } catch (_: java.io.IOException) { null } catch (_: SecurityException) { null } ?: continue
            val message = ToPage.image(type, bytes) ?: continue
            bridge.send(message)
            sent = true
        }
        return sent
    }

    /** The status bar's strip takes the page's main colour, the rest its background; the icons are dark or light to suit. */
    private fun paint(bar: Int, page: Int) {
        top.setBackgroundColor(bar)
        root.setBackgroundColor(page)
        window.decorView.setBackgroundColor(page)
        WindowCompat.getInsetsController(window, root).apply {
            isAppearanceLightStatusBars = Colors.isLight(bar)
            isAppearanceLightNavigationBars = Colors.isLight(page)
        }
    }
}
