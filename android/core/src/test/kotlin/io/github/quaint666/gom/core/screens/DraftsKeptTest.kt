package io.github.quaint666.gom.core.screens

import androidx.compose.runtime.saveable.SaverScope
import org.junit.Assert.assertEquals
import org.junit.Test

class DraftsKeptTest {
    private fun saved(vararg drafts: Pair<String, String>) = with(Writing.SAVER) {
        SaverScope { true }.save(drafts.associate { (chat, words) -> chat to Writing(words) }.toMutableMap())!!
    }

    // Requirement: MSG-67
    @Test
    fun a_saved_draft_comes_back_over_one_nobody_has_touched_and_not_over_one_just_sent() {
        val all = mutableMapOf("untouched" to Writing(), "sent" to Writing("going").also { it.sent() })

        Writing.keptIn(all).restore(saved("untouched" to "half a thought", "sent" to "already gone"))

        assertEquals("half a thought", all.getValue("untouched").draft.text.toString())
        assertEquals("", all.getValue("sent").draft.text.toString())
    }
}
