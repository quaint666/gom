package io.github.quaint666.gom.core.stickers

import io.github.quaint666.gom.shared.Lists
import java.io.File
import java.nio.file.Files
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Test

/** What was used lately, per person, on this phone. */
class RecentsTest {
    private val folder: File = Files.createTempDirectory("recents").toFile()
    private val file = File(folder, "recents.json")
    private val recents = Recents(file)
    private val own = Lists.stickerPacks.first().items

    @After
    fun remove() {
        folder.deleteRecursively()
    }

    // Requirement: MED-41
    @Test
    fun stickers_and_emoji_used_lately_are_kept_newest_first_and_each_once() {
        recents.usedSticker("u1", own[0])
        recents.usedSticker("u1", own[1])
        recents.usedSticker("u1", own[0])
        recents.usedEmoji("u1", "😀")

        val after = Recents(file)

        assertEquals(listOf(own[0], own[1]), after.stickers("u1"))
        assertEquals(listOf("😀"), after.emoji("u1"))
    }

    // Requirement: MED-41
    @Test
    fun only_the_newest_eight_stickers_are_kept() {
        own.take(9).forEach { recents.usedSticker("u1", it) }

        assertEquals(own.take(9).reversed().take(8), recents.stickers("u1"))
    }

    // Requirement: MED-41
    @Test
    fun another_person_sees_none_of_them_and_nothing_is_left_after_they_are_forgotten() {
        recents.usedSticker("u1", own[0])

        assertEquals(emptyList<String>(), recents.stickers("u2"))
        recents.forget()
        assertEquals(emptyList<String>(), recents.stickers("u1"))
    }

    // Requirement: MED-41
    @Test
    fun what_is_not_a_sticker_or_an_emoji_is_left_out() {
        recents.usedSticker("u1", "../kept")
        recents.usedEmoji("u1", "a")

        assertEquals(emptyList<String>(), recents.stickers("u1"))
        assertEquals(emptyList<String>(), recents.emoji("u1"))
    }
}
