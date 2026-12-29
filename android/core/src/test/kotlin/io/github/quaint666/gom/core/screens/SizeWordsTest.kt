package io.github.quaint666.gom.core.screens

import io.github.quaint666.gom.shared.EnWords
import io.github.quaint666.gom.shared.ViWords
import org.junit.Assert.assertEquals
import org.junit.Test

// no requirements in this file: how a size is written, as the pages write it (`formatSize` in text.ts)
class SizeWordsTest {
    @Test
    fun a_size_has_the_decimal_mark_of_the_language() {
        assertEquals("1,5 MB", size(1_572_864, ViWords.locale))
        assertEquals("1.5 MB", size(1_572_864, EnWords.locale))
        assertEquals("2 MB", size(2 * 1024 * 1024 - 1, ViWords.locale))
        assertEquals("1,5 GB", room(1_610_612_736, ViWords.locale))
        assertEquals("1.5 GB", room(1_610_612_736, EnWords.locale))
    }
}
