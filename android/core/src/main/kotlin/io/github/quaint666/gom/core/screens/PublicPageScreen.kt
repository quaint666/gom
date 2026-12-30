package io.github.quaint666.gom.core.screens

import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.layout.imePadding
import android.annotation.SuppressLint
import android.net.Uri
import android.webkit.CookieManager
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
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
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withLink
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
internal fun PublicPageScreen(gom: Gom, name: String, language: String, close: () -> Unit, browse: (Uri) -> Unit,
    fromSettings: Boolean = false) {
    var shown by rememberSaveable(name) { mutableStateOf(name) }
    var tried by rememberSaveable { mutableIntStateOf(0) }
    // The terms and the account-deletion page may be read in the other language.
    var said by rememberSaveable(language) { mutableStateOf(language) }
    // What the phone has of it is there as the page opens; what the server says then only takes its place (UX-21).
    val had = remember(shown, said) { gom.pages.held(said)?.let { publicPageWords(it, shown) } }
    var answer by remember(shown, said) { mutableStateOf<PageAnswer?>(had?.let { PageAnswer.Words(it) }) }
    LaunchedEffect(shown, said, tried) {
        if (answer == PageAnswer.Unreachable) answer = null
        val now = withContext(Dispatchers.IO) {
            val status = gom.pages.ask(said)
            val words = gom.pages.held(said)?.let { publicPageWords(it, shown) }
            when {
                // What was kept stands where the server could not be asked.
                words != null && status != 404 -> PageAnswer.Words(words)
                status == 404 || status in 200..299 -> PageAnswer.Web
                else -> PageAnswer.Unreachable
            }
        }
        answer = now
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
    val page = (now as? PageAnswer.Words)?.page
    val home = if (fromSettings && shown == name) words.common.backToSettings else page?.home ?: words.common.back
    // The terms and the account-deletion page stand with the mark in the middle and one way back, at the foot.
    val centred = shown == "terms" || shown == "delete-account"
    val news = shown == "whats-new"
    Box(Modifier.fillMaxSize().background(look.colour(look.pair.bg)).safeDrawingPadding().imePadding()) {
        key(shown) {
            Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
                if (!news) Gate()
                Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    if (!centred) Back(home, wide = false, back)
                    Brand(if (centred) Modifier.fillMaxWidth() else Modifier)
                    BasicText(page?.title.orEmpty(), Modifier.semantics { heading() }, style = style(look.pair.text, 22, FontWeight.Bold))
                    when (now) {
                        is PageAnswer.Words -> {
                            now.page.blocks.forEach { Block(gom, it, browse, cards = news) { shown = "privacy" } }
                            if (centred) Segments(listOf("vi" to "Tiếng Việt", "en" to "English"), said) { said = it }
                            if (!news) Back(home, wide = true, back)
                        }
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
}

/** The page's own way back (`.home-btn`): small at its head, the width of the column at its foot. */
@Composable
private fun Back(label: String, wide: Boolean, act: () -> Unit) {
    val look = LocalLook.current
    val shape = RoundedCornerShape(8.dp)
    Row(
        (if (wide) Modifier.fillMaxWidth() else Modifier).heightIn(min = 44.dp).clip(shape).background(look.colour(look.pair.surface))
            .border(1.dp, look.colour(look.pair.border), shape).clickable(role = Role.Button, onClick = act).padding(horizontal = 14.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally), verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(look.colour(look.pair.text), "M15 5l-7 7 7 7", size = 18.dp)
        BasicText(label, style = style(look.pair.text, 14, FontWeight.SemiBold))
    }
}

@Composable
private fun Block(gom: Gom, block: PageBlock, browse: (Uri) -> Unit, cards: Boolean = false, policy: () -> Unit) {
    val look = LocalLook.current
    val plain = style(look.pair.text, 15)
    when (block) {
        is PageBlock.Heading -> BasicText(block.text, Modifier.padding(top = 8.dp).semantics { heading() },
            style = style(look.pair.text, 17, FontWeight.Bold))
        is PageBlock.Para -> if (block.soft) Hint(block.text) else if (block.address == null) BasicText(block.text, style = plain)
            else BasicText(buildAnnotatedString {
                append(block.text)
                append(' ')
                val link = TextLinkStyles(SpanStyle(color = look.colour(look.pair.link), textDecoration = TextDecoration.Underline))
                withLink(LinkAnnotation.Url(block.address, link) { browse(block.address.toUri()) }) { append(block.address) }
            }, style = plain)
        is PageBlock.Bullets -> Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            block.items.forEachIndexed { at, item ->
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    BasicText(if (block.numbered) "${at + 1}." else "•", style = plain)
                    BasicText(item, style = plain)
                }
            }
        }
        is PageBlock.Fold -> Fold(gom, block, browse, cards, policy)
        is PageBlock.Address -> Button(block.label, secondary = true) { browse(block.url.toUri()) }
        is PageBlock.Policy -> LinkWords(block.label, act = policy)
        is PageBlock.Contact -> ContactForm(gom, block)
    }
}

/** A part that opens (`.fold`), a line under it; a release of What's new is a card of its own ([card]). */
@Composable
private fun Fold(gom: Gom, fold: PageBlock.Fold, browse: (Uri) -> Unit, card: Boolean, policy: () -> Unit) {
    val look = LocalLook.current
    var open by rememberSaveable(fold.title) { mutableStateOf(fold.open) }
    val shape = RoundedCornerShape(16.dp)
    Column(
        if (card) Modifier.fillMaxWidth().clip(shape).background(look.colour(look.pair.surface))
            .border(1.dp, look.colour(look.pair.border), shape).padding(horizontal = 12.dp)
        else Modifier.fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Row(
            Modifier.fillMaxWidth().heightIn(min = 48.dp).clip(RoundedCornerShape(8.dp)).clickable(role = Role.Button) { open = !open },
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            if (!card) Box(Modifier.rotate(if (open) 90f else 0f)) { Icon(look.colour(look.pair.muted), "M9 5l7 7-7 7", size = 18.dp) }
            val marker = fold.marker?.let { " · $it" }.orEmpty()
            BasicText(fold.title + marker, Modifier.weight(1f).semantics { heading() },
                style = style(look.pair.text, if (card) 15 else 17, FontWeight.Bold))
            if (card) Box(Modifier.rotate(if (open) 270f else 90f)) { Icon(look.colour(look.pair.muted), "M9 5l7 7-7 7", size = 16.dp) }
        }
        Unfold(open) {
            fold.content.forEach { Block(gom, it, browse, policy = policy) }
            Spacer(Modifier.height(4.dp))
        }
        if (!card) Box(Modifier.fillMaxWidth().height(1.dp).background(look.colour(look.pair.border)))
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
