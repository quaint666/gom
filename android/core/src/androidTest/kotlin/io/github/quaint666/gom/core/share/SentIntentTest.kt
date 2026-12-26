package io.github.quaint666.gom.core.share

import android.content.Intent
import io.github.quaint666.gom.sentBy
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class SentIntentTest {
    // Requirement: PLT-52
    @Test
    fun reopening_the_app_from_recent_apps_takes_no_old_share_again() {
        val share = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, "chào")

        assertEquals("chào", sentBy(share, "io.example.gom")?.words)
        assertNull(sentBy(Intent(share).addFlags(Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY), "io.example.gom"))
    }
}
