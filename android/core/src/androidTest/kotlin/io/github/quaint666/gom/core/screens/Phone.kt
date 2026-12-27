package io.github.quaint666.gom.core.screens

import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.ComposeContentTestRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.text.TextLayoutResult
import androidx.test.platform.app.InstrumentationRegistry
import io.github.quaint666.gom.core.Account
import io.github.quaint666.gom.core.BackupCodes
import io.github.quaint666.gom.core.CookieStore
import io.github.quaint666.gom.core.Gom
import io.github.quaint666.gom.core.Kept
import io.github.quaint666.gom.core.LocalCopies
import io.github.quaint666.gom.core.Seal
import io.github.quaint666.gom.core.Server
import io.github.quaint666.gom.core.WebViewData
import io.github.quaint666.gom.core.testSeal
import java.io.File
import java.util.UUID
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener

/** This phone against a server of the test's own: what a restart of the app finds again is [folder]. */
class Phone(val server: Server = Server()) : AutoCloseable {
    val folder = File(InstrumentationRegistry.getInstrumentation().targetContext.filesDir, "screens-${UUID.randomUUID()}").apply { mkdirs() }
    private val seal = testSeal()
    val cookies = CookieStore(File(folder, "session"), seal)
    val kept = Kept(folder)
    private val context = InstrumentationRegistry.getInstrumentation().targetContext
    private val database = "screens-${UUID.randomUUID()}.db"
    val copies = LocalCopies(context, database)

    /** Called, on the thread that asked, each time the backup code has been read from the disk. */
    var codeRead: () -> Unit = {}

    private val codes = BackupCodes(File(folder, "code"), object : Seal {
        override fun seal(clear: ByteArray) = seal.seal(clear)
        override fun open(sealed: ByteArray) = seal.open(sealed).also { codeRead() }
    })

    /** A backup code [user] has still to save. */
    fun keepCode(user: String, code: String) = codes.keep(user, code)

    /** The app as a new start finds it. */
    fun gom(): Gom {
        val http = server.http(cookies)
        val web = object : WebViewData {
            override fun cookies(origin: String): String? = null
            override fun delete() {}
        }
        val account = Account(http, cookies, kept, web, codes, copies)
        return Gom(server.origin, http, kept, account, copies).also { gom ->
            // The test's own package holds the library's assets.
            gom.stickers.bundled = { code -> context.assets.open("stickers/$code.webp") }
        }
    }

    override fun close() {
        server.close()
        // The copies stay open: the screen is taken down only after this, and the app may still be writing what it was last told.
        // Each phone has a database of its own name, and the test device is thrown away with it.
        folder.deleteRecursively()
    }
}

val session = "Set-Cookie" to "__Host-gom=s1; path=/; secure; httponly; samesite=lax"
const val ME = """{"id":"u1","gomId":"minh_tam","displayName":"Minh Tâm","language":"en","palette":"ngoc","standing":"member","termsNeeded":false}"""

fun ComposeContentTestRule.words(words: String): SemanticsNodeInteraction = onNodeWithText(words)

/** The field with this label. */
fun ComposeContentTestRule.field(label: String): SemanticsNodeInteraction = onNode(hasText(label) and hasSetTextAction())

/** What the field with this label draws: a hidden password's dots, not its letters. */
fun SemanticsNodeInteraction.drawn(): String {
    val layouts = mutableListOf<TextLayoutResult>()
    performSemanticsAction(SemanticsActions.GetTextLayoutResult) { check(it(layouts)) }
    return layouts.single().layoutInput.text.text
}

/** What the field with this label holds. */
fun SemanticsNodeInteraction.holds(): String = fetchSemanticsNode().config[SemanticsProperties.EditableText].text

/**
 * Taps the button or link that reads [words]: its click, not a touch at a place, which the keyboard coming up can move from under
 * the finger.
 */
fun ComposeContentTestRule.tap(words: String) {
    onNode(hasText(words) and hasClickAction() and !hasSetTextAction()).performScrollTo().performSemanticsAction(SemanticsActions.OnClick)
}

/** Goes frame by frame until [words] are drawn, [each] looking at every frame before that one. */
fun ComposeContentTestRule.framesUntil(words: String, each: () -> Unit = {}) {
    repeat(1000) {
        mainClock.advanceTimeByFrame()
        if (onAllNodes(hasText(words)).fetchSemanticsNodes().isNotEmpty()) return
        each()
        Thread.sleep(10)
    }
    error("never drawn: $words")
}

/** Waits for words to be on screen: the answer comes over a real connection. */
fun ComposeContentTestRule.await(words: String) {
    waitUntil(10_000) { onAllNodes(hasText(words)).fetchSemanticsNodes().isNotEmpty() }
}

/** Waits for a member's chats, then looks in Settings for who they are. */
fun ComposeContentTestRule.awaitSignedIn() {
    val settings = hasText("Settings") and hasClickAction()
    waitUntil(10_000) { onAllNodes(settings).fetchSemanticsNodes().isNotEmpty() }
    // Its click, not a touch at a place: the keyboard of the form just sent may still be moving the tabs.
    onNode(settings).performSemanticsAction(SemanticsActions.OnClick)
    await("@minh_tam")
}

/**
 * Lets the app's socket connect and stay, after the first route: without it the list says a second later that there is no
 * connection, which moves every row down under a test's finger.
 */
fun Server.connects() = socket(object : WebSocketListener() {
    override fun onOpen(webSocket: WebSocket, response: Response) {
        webSocket.send("""{"t":"ready","v":null}""")
    }
})
