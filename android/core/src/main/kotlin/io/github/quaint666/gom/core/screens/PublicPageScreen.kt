package io.github.quaint666.gom.core.screens

import android.annotation.SuppressLint
import android.net.Uri
import android.webkit.CookieManager
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.net.toUri
import io.github.quaint666.gom.core.Gom
import io.github.quaint666.gom.core.PageBlock
import io.github.quaint666.gom.core.PublicPage
import io.github.quaint666.gom.core.isGomStart
import io.github.quaint666.gom.core.isPublicPage
import io.github.quaint666.gom.core.publicPage
import io.github.quaint666.gom.core.publicPageWords
import io.github.quaint666.gom.core.say
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** What asking for a page's words came to. */
private sealed interface PageAnswer {
    data class Words(val page: PublicPage) : PageAnswer

    /** The server does not give them: the web page is shown. */
    data object Web : PageAnswer
    data object Unreachable : PageAnswer
}

/**
 * One of Gom's public pages (privacy, terms, help, what's new, account deletion) over the screen it was opened from, to which Back
 * returns (ACC-39): drawn by the app with the words the server holds (PLT-56).
 */
@Composable
internal fun PublicPageScreen(gom: Gom, name: String, language: String, close: () -> Unit, browse: (Uri) -> Unit) {
    var shown by rememberSaveable(name) { mutableStateOf(name) }
    var tried by rememberSaveable { mutableIntStateOf(0) }
    val answer by produceState<PageAnswer?>(null, shown, language, tried) {
        value = null
        value = withContext(Dispatchers.IO) {
            val got = gom.http.get("/api/pages/$language")
            when {
                got.ok -> publicPageWords(got.body, shown)?.let { PageAnswer.Words(it) } ?: PageAnswer.Web
                got.status == 404 -> PageAnswer.Web
                else -> PageAnswer.Unreachable
            }
        }
    }
    val back = { if (shown == name) close() else shown = name }
    val now = answer
    if (now == PageAnswer.Web) {
        WebPageScreen(gom.origin, shown, language, back, browse)
        return
    }
    BackHandler { back() }
    val words = LocalWords.current
    val look = LocalLook.current
    Box(Modifier.fillMaxSize().background(look.colour(look.pair.bg)).safeDrawingPadding()) {
        key(shown) {
            SettingsPage((now as? PageAnswer.Words)?.page?.title.orEmpty(), back, words.common.back) {
                when (now) {
                    is PageAnswer.Words -> now.page.blocks.forEach { Block(gom, it, browse) { shown = "privacy" } }
                    PageAnswer.Unreachable -> {
                        ErrorBox(words.errors.network)
                        Button(words.common.retry) { tried++ }
                    }
                    else -> Unit
                }
            }
        }
    }
}

@Composable
private fun Block(gom: Gom, block: PageBlock, browse: (Uri) -> Unit, policy: () -> Unit) {
    val look = LocalLook.current
    val plain = style(look.pair.text, 15)
    when (block) {
        is PageBlock.Heading -> BasicText(block.text, Modifier.padding(top = 8.dp).semantics { heading() },
            style = style(look.pair.text, 17, FontWeight.Bold))
        is PageBlock.Para -> if (block.soft) Hint(block.text) else BasicText(block.text, style = plain)
        is PageBlock.Bullets -> Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            block.items.forEachIndexed { at, item ->
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    BasicText(if (block.numbered) "${at + 1}." else "•", style = plain)
                    BasicText(item, style = plain)
                }
            }
        }
        is PageBlock.Fold -> Fold(gom, block, browse, policy)
        is PageBlock.Address -> LinkWords(block.label) { browse(block.url.toUri()) }
        is PageBlock.Policy -> LinkWords(block.label, act = policy)
        is PageBlock.Contact -> ContactForm(gom, block)
    }
}

@Composable
private fun Fold(gom: Gom, fold: PageBlock.Fold, browse: (Uri) -> Unit, policy: () -> Unit) {
    val look = LocalLook.current
    var open by rememberSaveable(fold.title) { mutableStateOf(fold.open) }
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(
            Modifier.fillMaxWidth().heightIn(min = 48.dp).clip(RoundedCornerShape(8.dp)).clickable(role = Role.Button) { open = !open },
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Box(Modifier.rotate(if (open) 90f else 0f)) { Icon(look.colour(look.pair.muted), "M9 5l7 7-7 7", size = 18.dp) }
            val marker = fold.marker?.let { " · $it" }.orEmpty()
            BasicText(fold.title + marker, Modifier.semantics { heading() }, style = style(look.pair.text, 17, FontWeight.Bold))
        }
        if (open) fold.content.forEach { Block(gom, it, browse, policy) }
    }
}

/** The privacy page's form. The server's hidden field against bots is always sent empty: there is no page here for one to fill. */
@Composable
private fun ContactForm(gom: Gom, form: PageBlock.Contact) {
    val words = LocalWords.current
    val limits = gom.client.kept()?.limits.orEmpty()
    val body = rememberTextFieldState()
    val reply = rememberTextFieldState()
    val sending = rememberSending()
    var sent by rememberSaveable { mutableStateOf(false) }
    if (sent) {
        Note(form.sent)
        return
    }
    ErrorBox(sending.failure?.let { words.say(it, limits) })
    Field(form.body, body, ContentType.PersonFullName, KeyboardType.Text, lines = 4, most = (limits["contactChars"] as? Long)?.toInt())
    Field(form.reply, reply, ContentType.EmailAddress, KeyboardType.Text, hint = form.replyHint,
        most = (limits["contactReplyChars"] as? Long)?.toInt())
    Button(form.send, enabled = !sending.busy && body.text.isNotBlank()) {
        sending.send({ gom.doors.contact(body.text.toString(), reply.text.toString()) }) { sent = true }
    }
}

/** The web page itself, for a server that does not give the words. The web view has no bridge, takes no cookie and stays on the
 *  public pages; any other address goes to the browser through [browse]. */
@SuppressLint("SetJavaScriptEnabled")
@Composable
private fun WebPageScreen(origin: String, name: String, language: String, close: () -> Unit, browse: (Uri) -> Unit) {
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
