package io.github.quaint666.gom.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class PublicPageWordsTest {
    private fun part(name: String, url: String = "") =
        """{"heading":"$name","items":["one"]${if (url.isEmpty()) "" else ""","download":"Get it","url":"$url""""}}"""

    private val pages = """{"locale":"en-GB",
        "terms":{"title":"Terms","version":"Version of {date}","date":"2026-12-26","intro":"Run by someone.",
            "sections":[{"title":"Age","paragraphs":["Sixteen."]},{"title":"Not allowed","points":["Spam."]}]},
        "help":{"title":"Setup guide","lead":"A few steps.","thisDevice":"This device","web":${part("Browser")},
            "linux":${part("Linux", "https://example.test/get")},"android":${part("Android")},"iphone":${part("iPhone")}},
        "whatsNew":{"title":"What's new","lead":"Each version.","version":"Version {version}",
            "releases":[{"version":"2.0","items":["b"]},{"version":"1.0","items":["a"]}]}}"""

    // Requirement: PLT-56, PLT-31
    @Test
    fun the_setup_guide_puts_this_devices_part_first_and_open() {
        val folds = publicPageWords(pages, "help")!!.blocks.filterIsInstance<PageBlock.Fold>()

        assertEquals(listOf("Android", "Browser", "Linux", "iPhone"), folds.map { it.title })
        assertEquals(listOf(true, false, false, false), folds.map { it.open })
        assertEquals(listOf("This device", null, null, null), folds.map { it.marker })
        assertEquals(PageBlock.Address("Get it", "https://example.test/get"), folds[2].content.last())
    }

    // Requirement: PLT-56
    @Test
    fun the_date_and_the_version_are_written_into_the_words() {
        val terms = publicPageWords(pages, "terms")!!
        val releases = publicPageWords(pages, "whats-new")!!.blocks.filterIsInstance<PageBlock.Fold>()

        assertEquals(PageBlock.Para("Version of 26 December 2026", soft = true), terms.blocks.first())
        assertEquals(listOf("Version 2.0", "Version 1.0"), releases.map { it.title })
        assertEquals(listOf(true, false), releases.map { it.open })
    }

    // no requirement: the look, as the web page has it
    @Test
    fun the_source_address_ends_the_sentence_that_leads_to_it() {
        val privacy = """{"locale":"en-GB","privacy":{"title":"Privacy","updated":"Updated {date}","date":"2026-12-26","intro":"Hi.","sections":[],
            "source":{"heading":"Source code","lead":"Read it at","url":"https://example.test/src"},
            "contact":{"heading":"Contact","lead":"Write.","body":"Message","reply":"Reply","replyHint":"Hint","send":"Send","sent":"Sent"}}}"""

        val blocks = publicPageWords(privacy, "privacy")!!.blocks

        assertEquals(PageBlock.Para("Read it at", address = "https://example.test/src"), blocks[blocks.indexOf(PageBlock.Heading("Source code")) + 1])
    }

    // Requirement: PLT-41
    @Test
    fun words_that_are_not_the_page_asked_for_are_not_drawn() {
        for (body in listOf("", "{}", "<html>", """{"locale":"en-GB"}""")) assertNull(body, publicPageWords(body, "terms"))
        assertNull(publicPageWords(pages, "privacy"))
    }
}
