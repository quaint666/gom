package io.github.quaint666.gom.core.send

import io.github.quaint666.gom.core.Server
import io.github.quaint666.gom.core.video.FakeCodec
import io.github.quaint666.gom.core.video.VideoFacts
import io.github.quaint666.gom.core.video.VideoMaker
import io.github.quaint666.gom.core.video.mp4
import io.github.quaint666.gom.core.thread.Attached
import io.github.quaint666.gom.core.e2e.Readable
import java.io.File
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

private const val UP = "POST /api/conversations/c/attachments"
private val LIMITS: Map<String, Any> = mapOf("videoBytes" to 100_000L, "fileBytes" to 1_000L, "posterBytes" to 1_000L,
    "thumbEdge" to 320L, "thumbQuality" to 70L)
private const val STORED = """{"id":"a1","kind":"image","name":"cat.webp","width":4,"height":3}"""

/** The pictures chosen for a message, on their way up. */
class TrayTest {
    @get:Rule val folder = TemporaryFolder()
    private val server = Server()
    private val cookies by lazy { server.cookies(folder.root) }
    private val http by lazy { server.http(cookies) }
    private val kept by lazy { File(folder.root, "tray") }
    private var asked = 0

    /** One second without sound: what 100,000 bytes can hold. */
    private val codec = FakeCodec(VideoFacts(1920, 1080, 1.0, false))

    /** The app as a new start finds it; nothing goes up until a test says so. */
    private fun tray() = Tray(http, kept, VideoMaker(codec)).also { it.kick = { asked++ } }

    @Before
    fun signedIn() = cookies.put("__Host-gom", "s1")

    @After
    fun stop() = server.close()

    private fun Tray.choose(name: String = "cat.jpg", words: String = "pixels", most: Long = 1_000) =
        add("u1", "c", name, most, words.byteInputStream())

    private fun Tray.states() = items("u1", "c").map { it.state }

    // Requirement: MED-33
    @Test
    fun a_chosen_picture_is_still_there_after_the_app_ends_and_then_goes_up() {
        server.route(UP, 201, STORED)
        tray().choose()

        val again = tray()
        assertEquals(listOf(Upload.WAITING), again.states())
        again.upload()

        assertEquals(listOf("pixels"), server.sent(UP))
        assertEquals(listOf("a1"), again.ready("u1", "c")?.map { it.id })
        assertEquals(1, asked)
    }

    // Requirement: MED-33
    @Test
    fun one_that_is_up_is_not_sent_again() {
        server.route(UP, 201, STORED)
        val tray = tray()
        tray.choose()
        tray.upload()

        tray.upload()
        tray().upload()

        assertEquals(1, server.sent(UP).size)
    }

    // Requirement: MED-33
    @Test
    fun with_no_server_it_waits_and_asks_to_be_run_again() {
        server.route(UP, 503)
        server.route(UP, 201, STORED)
        val tray = tray()
        tray.choose()

        assertTrue(tray.upload())
        assertEquals(listOf(Upload.WAITING), tray.states())
        assertNull(tray.ready("u1", "c"))

        assertEquals(false, tray.upload())
        assertEquals(listOf(Upload.UP), tray.states())
    }

    // Requirement: MED-22
    @Test
    fun a_refused_one_says_why_holds_the_message_back_and_can_be_tried_again() {
        server.route(UP, 422, """{"error":"invalid_image"}""")
        server.route(UP, 201, STORED)
        val tray = tray()
        tray.choose()

        tray.upload()
        assertEquals("invalid_image", tray.items("u1", "c").single().error)
        assertNull(tray.ready("u1", "c"))

        tray.retry(tray.items("u1", "c").single().key)
        tray.upload()
        assertEquals(listOf(Upload.UP), tray.states())
    }

    // Requirement: MED-33
    @Test
    fun one_taken_out_is_not_sent_and_leaves_no_copy() {
        server.route(UP, 201, STORED)
        val tray = tray()
        tray.choose()
        val key = tray.items("u1", "c").single().key

        tray.remove(key)
        tray.upload()

        assertEquals(emptyList<String>(), server.sent(UP))
        assertEquals(false, tray.file(key).exists())
    }

    // Requirement: MED-2
    @Test
    fun one_over_the_limit_is_not_sent() {
        server.route(UP, 201, STORED)
        val tray = tray()
        tray.choose(words = "eleven byte", most = 10)

        tray.upload()

        assertEquals("too_large", tray.items("u1", "c").single().error)
        assertEquals(emptyList<String>(), server.sent(UP))
    }

    // Requirement: ACC-41
    @Test
    fun signing_out_leaves_nothing_chosen_on_the_phone() {
        val tray = tray()
        tray.choose()

        tray.clear()

        assertEquals(false, kept.exists())
        assertEquals(emptyList<Upload>(), tray().states())
    }

    // Requirement: ACC-41
    @Test
    fun another_persons_pictures_are_dropped() {
        server.route(UP, 201, STORED)
        val tray = tray()
        tray.choose()

        tray.belongTo("u2")
        tray.upload()

        assertEquals(emptyList<String>(), server.sent(UP))
    }

    // Requirement: MSG-48
    @Test
    fun a_voice_message_goes_by_itself_once_and_does_not_hold_back_the_next_message() {
        server.route(UP, 201, """{"id":"v1","kind":"file","name":"v.wav","size":6,"audio":true}""")
        val tray = tray()
        tray.add("u1", "c", "v.wav", 1_000, "sounds".byteInputStream(), voice = true)

        // Still on its way: what is typed now does not wait for it.
        assertEquals(emptyList<String?>(), tray.ready("u1", "c")?.map { it.id })
        assertEquals(emptyList<String?>(), tray.takeVoices("u1") { _, file -> file.id })
        tray.upload()

        assertEquals(emptyList<String?>(), tray.ready("u1", "c")?.map { it.id })
        assertEquals(listOf("v1"), tray.takeVoices("u1") { _, file -> file.id })
        assertEquals(emptyList<String?>(), tray.takeVoices("u1") { _, file -> file.id })
        assertEquals(emptyList<Upload>(), tray().states())
    }

    private fun Tray.chooseVideo(most: Long = 100_000) =
        add("u1", "c", "clip.mov", most, mp4(200_000).inputStream(), isVideo = true)

    // Requirement: MED-9
    @Test
    fun a_video_over_the_limit_is_made_smaller_before_it_goes_up_and_its_still_follows() {
        server.route(UP, 201, """{"id":"a1","kind":"video","name":"clip.mp4","durationMs":60000}""")
        server.route("PUT /api/attachments/a1/poster", 204)
        tray().chooseVideo()

        val again = tray()
        again.upload()

        assertEquals(32, server.sent(UP).single().length)
        assertEquals(1, server.sent("PUT /api/attachments/a1/poster").size)
        assertEquals("clip.mp4", again.items("u1", "c").single().name)
        assertEquals(listOf(60_000L), again.ready("u1", "c")?.map { it.durationMs })
    }

    // Requirement: MED-9
    @Test
    fun a_video_too_long_is_said_so_in_the_tray_and_is_not_sent() {
        server.route(UP, 201, STORED)
        codec.facts = VideoFacts(1920, 1080, 600.0, true)
        codec.made = null
        val tray = tray()
        tray.chooseVideo()

        tray.upload()

        assertEquals("video_too_large", tray.items("u1", "c").single().error)
        assertNull(tray.ready("u1", "c"))
        assertEquals(emptyList<String>(), server.sent(UP))
    }

    private val gif = "GIF89a pixels"

    /** A tray of a chat that takes nothing readable, or of one not yet known. */
    private fun secret(judged: Readable = Readable.NO, sealable: String? = null) = tray().also {
        it.judge = { judged }
        it.seals = { _, _ -> sealable }
        it.picture = { _, name -> Prepared.Picture("redrawn".encodeToByteArray(), "small".encodeToByteArray(), 4, 3, false, name) }
        it.media = { file, name, poster -> prepareMedia(file, name, poster, LIMITS, VideoMaker(codec)::facts, drawn) }
    }

    // Requirement: E2E-38
    @Test
    fun a_chat_that_became_encrypted_while_a_video_was_made_ready_gets_nothing_readable() {
        server.route(UP, 201, STORED)
        val tray = secret()
        var asked = 0
        tray.judge = { if (asked++ == 0) Readable.YES else Readable.NO }
        tray.media = { _, _, _ -> ReadyFile.Refused("location_stays") }
        tray.chooseVideo()

        tray.upload()

        assertEquals("location_stays", tray.items("u1", "c").single().error)
        assertEquals(emptyList<String>(), server.sent(UP))
    }

    private val drawn = Draw { _, _, _ -> Drawn("little still".encodeToByteArray(), 4, 3) }

    private fun posted() = server.addresses(UP, "Origin").map { it.first.substringAfter('?', "") }

    // Requirement: E2E-73
    @Test
    fun a_picture_for_an_encrypted_chat_goes_up_sealed_with_its_small_version() {
        server.route(UP, 201, """{"id":"a1","kind":"image","name":"","size":23}""")
        server.route("PUT /api/attachments/a1/poster", 204)
        val tray = secret()
        tray.choose(words = gif)

        tray.upload()

        val sent = server.sent(UP) + server.sent("PUT /api/attachments/a1/poster")
        assertEquals(2, sent.size)
        assertTrue(sent.none { "redrawn" in it || "small" in it || "pixels" in it })
        val up = tray.ready("u1", "c")!!.single()
        assertEquals(listOf("a1", "cat.jpg"), listOf(up.id, up.sealed?.name))
    }

    // Requirement: E2E-38, E2E-10
    @Test
    fun nothing_goes_up_to_a_chat_not_yet_known_nor_a_file_whose_location_cannot_be_taken_out() {
        val waiting = secret(Readable.UNKNOWN)
        waiting.choose(words = gif)
        assertTrue(waiting.upload())
        assertEquals(listOf(Upload.WAITING), waiting.states())
        waiting.clear()

        val tray = secret()
        tray.choose(name = "clip.webm", words = "a video of another kind")
        tray.upload()

        assertEquals("location_stays", tray.items("u1", "c").single().error)
        assertTrue(server.sent(UP).isEmpty())
    }

    // Requirement: E2E-77, E2E-73
    @Test
    fun a_file_for_an_encrypted_chat_goes_up_sealed_and_its_name_only_inside_the_message() {
        server.route(UP, 201, """{"id":"a1","kind":"file","name":"","size":27}""")
        val tray = secret()
        tray.choose(name = "notes.txt", words = "plain words")

        tray.upload()

        assertEquals(listOf("sealed=true&kind=file"), posted())
        assertTrue("plain words" !in server.sent(UP).single())
        val up = tray.ready("u1", "c")!!.single()
        assertEquals(listOf("file", "notes.txt", "notes.txt"), listOf(up.kind, up.name, up.sealed?.name))
        assertEquals(11, up.sealed?.part?.n)
    }

    // Requirement: E2E-77, MED-9
    @Test
    fun a_video_for_an_encrypted_chat_is_made_ready_and_goes_up_sealed_with_its_still() {
        server.route(UP, 201, """{"id":"a1","kind":"video","name":"","size":48}""")
        server.route("PUT /api/attachments/a1/poster", 204)
        val tray = secret()
        tray.chooseVideo()

        tray.upload()

        assertEquals(listOf("sealed=true&kind=video"), posted())
        assertTrue("ftyp" !in server.sent(UP).single())
        assertTrue("little still" !in server.sent("PUT /api/attachments/a1/poster").single())
        val ref = tray.ready("u1", "c")!!.single().sealed!!
        // What the prepared file is, not the one chosen.
        assertEquals(listOf(32, 1920, 1080, 1_000), listOf(ref.part.n, ref.w, ref.h, ref.ms))
        assertEquals(12, ref.t?.n)
    }

    // Requirement: E2E-38, E2E-77
    @Test
    fun a_video_for_a_chat_that_nothing_can_be_sealed_for_is_refused_before_it_is_made_ready() {
        server.route(UP, 201, STORED)
        val tray = secret(sealable = "chat_blocked")
        tray.chooseVideo()

        tray.upload()

        assertEquals("chat_blocked", tray.items("u1", "c").single().error)
        assertNull(codec.planned)
        assertEquals(emptyList<String>(), server.sent(UP))
    }

    // Requirement: E2E-97
    @Test
    fun a_file_passed_on_into_an_encrypted_chat_goes_up_sealed_and_stays_in_no_tray() {
        server.route(UP, 201, """{"id":"44444444-4444-4444-8444-444444444444","kind":"file","name":"","size":27}""")
        val tray = secret()

        val answer = tray.passOn("u1", "c", "notes.txt", "plain words".byteInputStream())

        assertEquals(201, answer.status)
        assertEquals("notes.txt", Attached.of(JSONObject(answer.body))?.sealed?.name)
        assertEquals(listOf("sealed=true&kind=file"), posted())
        assertEquals(emptyList<TrayItem>(), tray.items("u1", "c"))
        assertEquals(emptyList<TrayItem>(), tray().items("u1", "c"))
    }
}
