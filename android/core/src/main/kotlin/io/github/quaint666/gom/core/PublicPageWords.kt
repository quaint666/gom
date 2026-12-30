package io.github.quaint666.gom.core

import org.json.JSONException
import org.json.JSONObject
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.time.format.DateTimeParseException
import java.time.format.FormatStyle
import java.util.Locale

/** One piece of a public page, in the order it is drawn. */
sealed interface PageBlock {
    data class Heading(val text: String) : PageBlock
    /** [address], where there is one, ends the sentence as a link, as the page has it. */
    data class Para(val text: String, val soft: Boolean = false, val address: String? = null) : PageBlock
    data class Bullets(val items: List<String>, val numbered: Boolean = false) : PageBlock

    /** A part that a press on its title opens and closes; [marker] stands after the title. */
    data class Fold(val title: String, val open: Boolean, val content: List<PageBlock>, val marker: String? = null) : PageBlock

    /** An address elsewhere, for the browser. */
    data class Address(val label: String, val url: String) : PageBlock

    /** The way to the privacy page. */
    data class Policy(val label: String) : PageBlock

    /** The privacy page's form to whoever runs this Gom. */
    data class Contact(val body: String, val reply: String, val replyHint: String, val send: String, val sent: String) : PageBlock
}

/** [home] is what the page's way back says where it did not come from Settings; null where the server does not say. */
data class PublicPage(val title: String, val blocks: List<PageBlock>, val home: String? = null)

/**
 * The page [name] out of [body], the answer of `GET /api/pages/{language}` (PLT-56), laid out as the web draws it; null when the
 * answer is not that. The setup guide puts the Android app's part first and open (PLT-31).
 */
fun publicPageWords(body: String, name: String): PublicPage? = try {
    val pages = JSONObject(body)
    val locale = Locale.forLanguageTag(pages.getString("locale"))
    val start = pages.optJSONObject("privacy")?.text("home")
    when (name) {
        "privacy" -> privacy(pages.getJSONObject("privacy"), locale)
        "terms" -> terms(pages.getJSONObject("terms"), locale)
        "delete-account" -> removal(pages.getJSONObject("removal"))
        "help" -> help(pages.getJSONObject("help"))
        "whats-new" -> whatsNew(pages.getJSONObject("whatsNew"))
        else -> null
    }?.copy(home = if (name == "help") pages.getJSONObject("help").text("home") else start)
} catch (_: JSONException) {
    null
} catch (_: DateTimeParseException) {
    null
}

private fun JSONObject.lines(name: String): List<String> = getJSONArray(name).let { list -> List(list.length()) { list.getString(it) } }

private fun JSONObject.objects(name: String): List<JSONObject> = getJSONArray(name).let { list -> List(list.length()) { list.getJSONObject(it) } }

/** The words with their "{date}" written as this language writes a date. */
private fun JSONObject.dated(name: String, locale: Locale): String = getString(name)
    .replace("{date}", LocalDate.parse(getString("date")).format(DateTimeFormatter.ofLocalizedDate(FormatStyle.LONG).withLocale(locale)))

private fun privacy(page: JSONObject, locale: Locale) = PublicPage(page.getString("title"), buildList {
    add(PageBlock.Para(page.dated("updated", locale), soft = true))
    add(PageBlock.Para(page.getString("intro")))
    page.objects("sections").forEachIndexed { at, section ->
        add(PageBlock.Fold(section.getString("heading"), at == 0, listOf(PageBlock.Bullets(section.lines("items")))))
    }
    page.optJSONObject("source")?.let {
        add(PageBlock.Heading(it.getString("heading")))
        add(PageBlock.Para(it.getString("lead"), address = it.getString("url")))
    }
    val contact = page.getJSONObject("contact")
    add(PageBlock.Heading(contact.getString("heading")))
    add(PageBlock.Para(contact.getString("lead")))
    add(PageBlock.Contact(contact.getString("body"), contact.getString("reply"), contact.getString("replyHint"), contact.getString("send"),
        contact.getString("sent")))
})

/** Sections of a heading over paragraphs and points, as the terms and the account-deletion page have them. */
private fun sections(page: JSONObject): List<PageBlock> = page.objects("sections").flatMap { section ->
    buildList {
        add(PageBlock.Heading(section.getString("title")))
        if (section.has("paragraphs")) addAll(section.lines("paragraphs").map { PageBlock.Para(it) })
        if (section.has("points")) add(PageBlock.Bullets(section.lines("points")))
    }
}

private fun terms(page: JSONObject, locale: Locale) = PublicPage(page.getString("title"),
    listOf(PageBlock.Para(page.dated("version", locale), soft = true), PageBlock.Para(page.getString("intro"))) + sections(page))

private fun removal(page: JSONObject) = PublicPage(page.getString("title"),
    listOf(PageBlock.Para(page.getString("intro"))) + sections(page) + PageBlock.Policy(page.getString("policy")))

private fun help(page: JSONObject) = PublicPage(page.getString("title"), buildList {
    add(PageBlock.Para(page.getString("lead")))
    for (device in listOf("android", "web", "linux", "iphone")) {
        val part = page.getJSONObject(device)
        val steps = buildList {
            add(PageBlock.Bullets(part.lines("items"), numbered = true))
            part.text("url")?.let { add(PageBlock.Address(part.getString("download"), it)) }
        }
        val here = device == "android"
        add(PageBlock.Fold(part.getString("heading"), here, steps, page.getString("thisDevice").takeIf { here }))
    }
})

private fun whatsNew(page: JSONObject) = PublicPage(page.getString("title"), buildList {
    add(PageBlock.Para(page.getString("lead")))
    val version = page.getString("version")
    page.objects("releases").forEachIndexed { at, release ->
        add(PageBlock.Fold(version.replace("{version}", release.getString("version")), at == 0,
            listOf(PageBlock.Bullets(release.lines("items")))))
    }
})
