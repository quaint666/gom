package io.github.quaint666.gom.core.screens

import android.annotation.SuppressLint
import android.net.Uri
import android.webkit.RenderProcessGoneDetail
import android.webkit.CookieManager
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.net.toUri
import io.github.quaint666.gom.core.isGomStart
import io.github.quaint666.gom.core.isPublicPage
import io.github.quaint666.gom.core.publicPage

/**
 * One of Gom's public pages (privacy, terms, help) over the screen it was opened from, to which Back returns (ACC-39). The web view
 * has no bridge, takes no cookie and stays on those pages; any other address goes to the browser through [browse].
 */
@SuppressLint("SetJavaScriptEnabled")
@Composable
fun PublicPageScreen(origin: String, name: String, language: String, close: () -> Unit, browse: (Uri) -> Unit) {
    val look = LocalLook.current
    val back = LocalWords.current.common.back
    var web by remember { mutableStateOf<WebView?>(null) }
    fun goBack() {
        val view = web
        if (view != null && view.canGoBack()) view.goBack() else close()
    }
    BackHandler { goBack() }
    Column(Modifier.fillMaxSize().background(look.colour(look.pair.bg)).safeDrawingPadding()) {
        Box(
            Modifier.size(48.dp).clip(CircleShape).clickable(role = Role.Button) { goBack() }.semantics { contentDescription = back },
            contentAlignment = Alignment.Center,
        ) { Icon(look.colour(look.pair.text), "M15 5l-7 7 7 7") }
        AndroidView(
            factory = { context ->
                WebView(context).apply {
                    // The pages are drawn by script.
                    settings.javaScriptEnabled = true
                    settings.allowFileAccess = false
                    settings.allowContentAccess = false
                    CookieManager.getInstance().setAcceptCookie(false)
                    // The help page puts the part of the device it is named first: here the Android app's (PLT-31).
                    settings.userAgentString = "${settings.userAgentString} GomAndroid"
                    webViewClient = object : WebViewClient() {
                        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                            val address = request.url.toString()
                            if (isPublicPage(origin, address)) return false
                            // The page's own way back returns to the screen under it (ACC-39).
                            if (isGomStart(origin, address)) close() else browse(address.toUri())
                            return true
                        }

                        /** The web view's own process is gone (a phone short of memory): the page closes, the app goes on. */
                        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                            close()
                            return true
                        }
                    }
                    loadUrl(publicPage(origin, name, language))
                    web = this
                }
            },
            modifier = Modifier.fillMaxSize(),
            onRelease = { it.destroy(); web = null },
        )
    }
}
