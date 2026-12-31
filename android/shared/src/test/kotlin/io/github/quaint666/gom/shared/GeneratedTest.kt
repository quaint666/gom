// no requirements in this file: that the Kotlin the build writes compiles and holds what the pages have (docs/architecture.md)
package io.github.quaint666.gom.shared

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** The values are written out, not read from the sources, so that a changed one shows. */
class GeneratedTest {
    private val ngoc = Colours.pairs.getValue("ngoc")

    @Test
    fun aColourInLightDarkAndPureBlack() {
        assertEquals(0xFFF5ECDC.toInt(), ngoc.bg.colour(isDark = false, pureBlack = false, lift = 72))
        assertEquals(0xFF101818.toInt(), ngoc.bg.colour(isDark = true, pureBlack = false, lift = 100))
        assertEquals(0xFF000000.toInt(), ngoc.bg.colour(isDark = true, pureBlack = true, lift = 100))
    }

    @Test
    fun theDepthSliderMixesOnlyWhatTheStylesheetMixes() {
        // #101818 at 50 percent with black.
        assertEquals(0xFF080C0C.toInt(), ngoc.bg.colour(isDark = true, pureBlack = false, lift = 50))
        assertEquals(0xFFF0F4F1.toInt(), ngoc.text.colour(isDark = true, pureBlack = false, lift = 50))
    }

    @Test
    fun everyPairHasItsColours() {
        assertEquals(listOf("ngoc", "la", "troi", "man", "nghe", "son"), Lists.palettes)
        assertEquals(Lists.palettes, Colours.pairs.keys.toList())
        assertEquals(0xFF2F6F66.toInt(), ngoc.btn.light)
        assertEquals(0xFF38000000.toInt(), Colours.shadow.light)
    }

    @Test
    fun theBackgroundsEmojiAndStickers() {
        assertEquals(13, Lists.patterns.size)
        assertEquals(listOf("smileys", "people", "nature", "food", "travel", "activities", "objects", "symbols", "flags"), Lists.stickerPacks.map { it.key })
        assertEquals("😀", Lists.emojiGroups.first().items.first())
        assertEquals("1f600", Lists.stickerPacks.first().items.first())
        assertFalse(Lists.stickerPacks.any { "1f1e7_1f1fb" in it.items })
        assertTrue(Lists.stickerPacks.any { "1f1f3_1f1f4" in it.items })
    }
}
