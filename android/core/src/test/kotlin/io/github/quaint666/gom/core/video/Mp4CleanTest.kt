package io.github.quaint666.gom.core.video

import java.io.File
import java.util.Base64
import org.json.JSONObject
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** Against tests/vectors/mp4-location.json, which the server's and the web's tests run too. */
class Mp4CleanTest {
    @get:Rule val folder = TemporaryFolder()

    // Requirement: SEC-26
    @Test
    fun location_and_times_come_out_as_the_shared_vectors_say_and_what_cannot_be_cleaned_is_refused() {
        val cases = JSONObject(File("../../tests/vectors/mp4-location.json").readText()).getJSONArray("cases")
        for (index in 0 until cases.length()) {
            val case = cases.getJSONObject(index)
            val says = case.getString("says")
            val file = folder.newFile().apply { writeBytes(Base64.getDecoder().decode(case.getString("given"))) }

            val done = cleanMp4(file)

            assertEquals(says, !case.isNull("client"), done)
            if (done) assertArrayEquals(says, Base64.getDecoder().decode(case.getString("client")), file.readBytes())
        }
    }
}
