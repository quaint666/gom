package io.github.quaint666.gom.core

import io.github.quaint666.gom.shared.EnWords
import io.github.quaint666.gom.shared.ViWords
import java.util.Locale
import org.junit.Assert.assertEquals
import org.junit.Test

class WordsTest {
    // Requirement: ACC-14
    @Test
    fun the_accounts_language_wins_over_the_phones() {
        assertEquals(EnWords, wordsFor("en", Locale.forLanguageTag("vi-VN")))
        assertEquals(ViWords, wordsFor("vi", Locale.US))
    }

    // Requirement: ACC-14
    @Test
    fun with_none_known_an_english_phone_gets_english_and_every_other_vietnamese() {
        assertEquals(EnWords, wordsFor(null, Locale.UK))
        assertEquals(ViWords, wordsFor(null, Locale.FRANCE))
        assertEquals(ViWords, wordsFor("de", Locale.GERMANY))
    }
}
