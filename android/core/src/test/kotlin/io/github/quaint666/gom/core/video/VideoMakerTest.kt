package io.github.quaint666.gom.core.video

import java.io.File
import java.util.Base64
import org.json.JSONObject
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** A file that starts as an MP4 does and holds no track, padded to [size] bytes. */
internal fun mp4(size: Int = 16): ByteArray = ByteArray(size).also { bytes ->
    byteArrayOf(0, 0, 0, 16).copyInto(bytes)
    "ftypisom".toByteArray().copyInto(bytes, 4)
    if (size > 16) {
        val rest = size - 16
        for (i in 0 until 4) bytes[16 + i] = (rest shr (24 - i * 8)).toByte()
        "mdat".toByteArray().copyInto(bytes, 20)
    }
}

/** Stands in for the phone's codecs. */
internal class FakeCodec(var facts: VideoFacts? = VideoFacts(1920, 1080, 60.0, true), var made: ByteArray? = mp4(32),
    var copied: ByteArray? = null) : VideoCodec {
    var planned: VideoPlan? = null

    override fun facts(file: File) = facts

    override fun transcode(source: File, out: File, plan: VideoPlan, progress: (Float) -> Unit, stopped: () -> Boolean): Boolean {
        planned = plan
        out.writeBytes(made ?: return false)
        return true
    }

    override fun copy(source: File, out: File): Boolean {
        out.writeBytes(copied ?: return false)
        return true
    }

    override fun picture(video: File) = byteArrayOf(1, 2, 3)
}

class VideoMakerTest {
    @get:Rule val folder = TemporaryFolder()
    private val codec = FakeCodec()
    private val out by lazy { File(folder.root, "out") }
    private val still by lazy { File(folder.root, "still") }

    private fun source(bytes: ByteArray) = folder.newFile().apply { writeBytes(bytes) }

    private fun make(source: File, most: Long = 45L * 1024 * 1024, stopped: Boolean = false) =
        VideoMaker(codec).make(source, out, still, most, {}) { stopped }

    // Requirement: MED-9
    @Test
    fun a_video_is_made_again_as_its_length_plans_with_a_still_picture() {
        assertEquals(Ready.Made, make(source(mp4(64))))

        assertEquals(VideoPlan(1280, 720, 2_000_000), codec.planned)
        assertEquals(32L, out.length())
        assertArrayEquals(byteArrayOf(1, 2, 3), still.readBytes())
    }

    // Requirement: MED-9
    @Test
    fun one_the_phone_cannot_convert_goes_as_it_is_when_it_fits() {
        codec.made = null

        assertEquals(Ready.Made, make(source(mp4(64))))

        assertEquals(64L, out.length())
    }

    // Requirement: MED-9
    @Test
    fun one_too_long_says_so_and_one_the_phone_cannot_shrink_says_that() {
        codec.made = null
        codec.facts = VideoFacts(1920, 1080, 1.0, false)
        assertEquals(Ready.Refused("video_cannot_shrink"), make(source(mp4(200_000)), most = 100_000))

        codec.facts = VideoFacts(1920, 1080, 600.0, true)
        assertEquals(Ready.Refused("video_too_large"), make(source(mp4(200_000)), most = 100_000))
    }

    // Requirement: SEC-26
    @Test
    fun a_picked_mp4_that_goes_as_it_is_loses_its_location_and_one_that_keeps_it_is_refused() {
        codec.made = null
        val cases = JSONObject(File("../../tests/vectors/mp4-location.json").readText()).getJSONArray("cases")
        for (index in 0 until cases.length()) {
            val case = cases.getJSONObject(index)
            val says = case.getString("says")

            val ready = make(source(Base64.getDecoder().decode(case.getString("given"))))

            if (case.isNull("client")) assertEquals(says, Ready.Refused("location_stays"), ready)
            else assertArrayEquals(says, Base64.getDecoder().decode(case.getString("client")), out.readBytes())
        }
    }

    // Requirement: SEC-30
    @Test
    fun one_that_is_not_an_mp4_goes_only_as_a_new_one_and_else_is_refused() {
        codec.made = null
        val webm = source(byteArrayOf(0x1A, 0x45, 0xDF.toByte(), 0xA3.toByte(), 0, 0, 0, 0, 0, 0, 0, 0))
        assertEquals(Ready.Refused("location_stays"), make(webm))

        codec.copied = mp4(32)
        assertEquals(Ready.Made, make(webm))
        assertArrayEquals(mp4(32), out.readBytes())
    }

    // Requirement: MED-33
    @Test
    fun one_stopped_is_left_to_be_made_again() {
        assertEquals(Ready.Stopped, make(source(mp4(64)), stopped = true))

        assertFalse(still.exists())
    }
}
