package io.github.quaint666.gom.shared

import kotlin.math.roundToInt

/**
 * A colour of the stylesheet, as ARGB, in light, in dark and in pure black. `lifted`: the dark one is mixed with black by the
 * person's dark depth (Lists.LIFT_DEFAULT and its limits), as the stylesheet's `color-mix` does.
 */
data class Tone(val light: Int, val dark: Int = light, val black: Int = dark, val lifted: Boolean = false) {
    fun colour(isDark: Boolean, pureBlack: Boolean, lift: Int): Int = when {
        !isDark -> light
        pureBlack -> black
        lifted -> mixedWithBlack(dark, lift)
        else -> dark
    }

    private fun mixedWithBlack(colour: Int, percent: Int): Int {
        fun channel(shift: Int) = (((colour ushr shift) and 0xFF) * percent / 100f).roundToInt() shl shift
        return (colour and 0xFF000000.toInt()) or channel(16) or channel(8) or channel(0)
    }
}
