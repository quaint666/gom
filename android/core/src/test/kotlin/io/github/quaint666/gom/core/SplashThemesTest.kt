package io.github.quaint666.gom.core

import io.github.quaint666.gom.shared.Lists
import java.io.File
import org.junit.Assert.assertTrue
import org.junit.Test

class SplashThemesTest {
    // Requirement: SET-17
    @Test
    fun every_colour_pair_has_an_opening_screen_in_its_own_colours() {
        val themes = File("../native/src/main/res/values/splash_themes.xml").readText()
        val screen = File("../native/src/main/kotlin/io/github/quaint666/gom/nativeapp/MainActivity.kt").readText()

        for (pair in Lists.palettes) {
            val theme = themes.substringAfter("<style name=\"Theme.Native.$pair\">", "").substringBefore("</style>")
            assertTrue(pair, "@color/splash_bg_$pair<" in theme && "@color/splash_btn_$pair<" in theme)
            assertTrue(pair, "\"$pair\" to R.style.Theme_Native_$pair" in screen)
        }
    }
}
