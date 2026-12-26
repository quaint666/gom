package io.github.quaint666.gom

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Test

class DrawablesTest {
    /**
     * An arc's two flags must stand apart ("0 0 -3", not "00-3"): Android's drawable reader takes "00" for one number and draws
     * nothing, while Compose and browsers read the short form.
     */
    // no requirement: a drawing Android cannot read
    @Test
    fun every_arc_in_a_drawable_has_its_flags_apart() {
        val number = Regex("""-?(\d+\.\d+|\.\d+|\d+)""")
        // The calls module's drawables are part of this app too.
        val bad = sequenceOf("src/main/res", "../calls/src/main/res").flatMap { File(it).walk() }.filter { it.name.endsWith(".xml") && it.parentFile?.name?.startsWith("drawable") == true }.flatMap { file ->
            Regex("""pathData="([^"]*)"""").findAll(file.readText()).flatMap { path ->
                Regex("""[aA]([^a-zA-Z]*)""").findAll(path.groupValues[1]).filter { arc ->
                    val parts = number.findAll(arc.groupValues[1]).map { it.value }.toList()
                    parts.size % 7 != 0 || parts.chunked(7).any { it.size == 7 && (it[3] !in setOf("0", "1") || it[4] !in setOf("0", "1")) }
                }.map { "${file.name}: ${it.value}" }
            }
        }.toList()
        assertEquals(emptyList<String>(), bad)
    }
}
