package io.github.quaint666.gom.core.screens

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** The names of files of messages: which are warned about, and what one is saved as. */
class FileNameTest {
    // Requirement: MED-7
    @Test
    fun an_app_file_is_known_by_the_end_of_its_name() {
        assertTrue(isAppFile("thiep.apk"))
        assertTrue(isAppFile("Sổ.XLSM "))
        assertFalse(isAppFile("apk"))
        assertFalse(isAppFile("anh.apk.zip"))
    }

    // Requirement: MED-3, PLT-33
    @Test
    fun a_name_is_never_a_path_and_never_cut_inside_a_letter() {
        assertEquals("Báo cáo 2026.pdf", cleanName("Báo cáo 2026.pdf", "file"))
        assertEquals("a.txt", cleanName("../../x\\a.txt", "file"))
        assertEquals("gpj.exe", cleanName("\u202Egpj\u0000.exe", "file"))
        assertEquals("file", cleanName("..", "file"))
        assertEquals("a".repeat(119), cleanName("a".repeat(119) + "\uD83D\uDE00", "file"))
    }
}
