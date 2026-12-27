package io.github.quaint666.gom.core.e2e

import java.io.File
import java.security.KeyFactory
import java.security.Signature
import java.security.spec.PKCS8EncodedKeySpec
import java.security.spec.X509EncodedKeySpec
import java.util.Base64
import org.json.JSONObject
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Test

/** Against tests/vectors/encrypted-files.json, which the web's tests run too. */
class SealedFormatsTest {
    private val vectors = JSONObject(File("../../tests/vectors/encrypted-files.json").readText())
    private val inputs = vectors.getJSONObject("inputs")
    private val contentKey = hex(inputs.getString("contentKey"))
    private val devicePublic = hex(vectors.getString("devicePublic"))

    private fun hex(text: String) = ByteArray(text.length / 2) { text.substring(2 * it, 2 * it + 2).toInt(16).toByte() }
    private fun hex(bytes: ByteArray) = bytes.joinToString("") { "%02x".format(it) }
    private fun next(value: String): Random = { n -> hex(value).also { assertEquals(n, it.size) } }
    private fun patterned(n: Int) = ByteArray(n) { (it % 251).toByte() }

    private fun header(revision: Int = 0) = Header(
        inputs.getString("chat"), inputs.getString("sender"), inputs.getString("clientId"), inputs.getString("replyTo"),
        inputs.getLong("keyNumber"), revision,
    )

    // The device's key, as the JVM's own Ed25519 takes it: the phone signs in the MLS library.
    private val sign: Sign = { message ->
        val key = KeyFactory.getInstance("Ed25519")
            .generatePrivate(PKCS8EncodedKeySpec(hex("302e020100300506032b657004220420" + inputs.getString("deviceSeed"))))
        Signature.getInstance("Ed25519").run {
            initSign(key)
            update(message)
            sign()
        }
    }
    private val verify: Verify = { public, message, signature ->
        val key = KeyFactory.getInstance("Ed25519").generatePublic(X509EncodedKeySpec(hex("302a300506032b6570032100") + public))
        Signature.getInstance("Ed25519").run {
            initVerify(key)
            update(message)
            signature.size == 64 && verify(signature)
        }
    }

    private fun files(): List<FileRef> = vectors.getJSONArray("files").let { all ->
        (0 until all.length()).map { all.getJSONObject(it) }.map {
            FileRef(
                it.getString("id"), SealedPart(it.getString("k"), it.getString("sha"), it.getInt("n")),
                FileKind.entries.single { kind -> kind.word == it.getString("kind") }, it.getString("name"),
            )
        }
    }

    // no requirement: that both clients make the same bytes
    @Test
    fun a_sealed_file_is_the_bytes_of_the_shared_vectors() {
        val blobs = vectors.getJSONArray("blobs")
        for (i in 0 until blobs.length()) {
            val v = blobs.getJSONObject(i)
            val n = v.getInt("n")
            val plain = if (v.has("plainText")) v.getString("plainText").encodeToByteArray() else patterned(n)
            val out = sealBlob(plain, next(inputs.getString("fileKey")))
            assertEquals(v.getInt("length"), out.sealed.size)
            assertEquals(v.getString("sha256"), hex(out.sha))
            if (v.has("sealed")) assertEquals(v.getString("sealed"), hex(out.sealed))
            if (v.has("last24")) assertEquals(v.getString("last24"), hex(out.sealed.copyOfRange(out.sealed.size - 24, out.sealed.size)))
            assertArrayEquals(plain, openBlob(out.sealed, out.key, out.sha, n))
        }
    }

    // Requirement: E2E-73
    @Test
    fun every_file_has_a_key_of_its_own_and_shows_nothing() {
        val plain = "chào ".repeat(20).encodeToByteArray()
        val one = sealBlob(plain)
        val two = sealBlob(plain)
        assertFalse(one.key.contentEquals(two.key))
        assertFalse(one.sealed.contentEquals(two.sealed))
        assertFalse(one.sealed.decodeToString().contains("chào"))
    }

    // Requirement: E2E-74
    @Test
    fun a_file_cut_short_lengthened_altered_or_another_is_refused() {
        val out = sealBlob(patterned(70_000))
        val altered = out.sealed.copyOf().also { it[100] = (it[100].toInt() xor 1).toByte() }
        for (refused in listOf(out.sealed.copyOf(out.sealed.size - 1), out.sealed + 0.toByte(), altered)) {
            assertNull(openBlob(refused, out.key, out.sha, 70_000))
            // Whatever hash comes with it.
            assertNull(openBlob(refused, out.key, sha256(refused), 70_000))
        }
        for (n in listOf(69_999, 70_001, 0, -1)) assertNull(openBlob(out.sealed, out.key, out.sha, n))
        assertNull(openBlob(out.sealed, out.key, sha256(ByteArray(1)), 70_000))
        assertNull(openBlob(out.sealed, ByteArray(32), out.sha, 70_000))
        assertNotNull(openBlob(out.sealed, out.key, out.sha, 70_000))
    }

    // Requirement: E2E-74
    @Test
    fun a_file_with_chunks_moved_or_its_end_left_off_is_refused() {
        val out = sealBlob(patterned(2 * 65_536))
        val first = out.sealed.copyOf(65_552)
        val swapped = out.sealed.copyOfRange(65_552, out.sealed.size) + first
        assertNull(openBlob(swapped, out.key, sha256(swapped), 2 * 65_536))
        assertNull(openBlob(first, out.key, sha256(first), 65_536))
    }

    // Requirement: E2E-74
    @Test
    fun nothing_of_no_length_is_sealed_or_opened() {
        assertThrows(IllegalArgumentException::class.java) { sealBlob(ByteArray(0)) }
        assertNull(openBlob(ByteArray(0), ByteArray(32), sha256(ByteArray(0)), 0))
    }

    // no requirement: that both clients make the same bytes
    @Test
    fun a_message_and_its_files_are_sealed_signed_and_opened_as_the_shared_vectors_say() {
        val sender = inputs.getString("sender")
        val clientId = inputs.getString("clientId")
        assertEquals(vectors.getString("filesKey"), hex(filesKey(contentKey, sender, clientId)))
        assertEquals(vectors.getString("messageKey"), hex(messageKey(contentKey, sender, clientId)))
        val messages = vectors.getJSONArray("messages")
        for (i in 0 until messages.length()) {
            val v = messages.getJSONObject(i)
            val header = header(v.getInt("revision"))
            val box = sealFiles(contentKey, header, files(), next(v.getString("boxNonce")))
            assertEquals(v.getString("box"), hex(Base64.getDecoder().decode(box)))
            val content = Content.Words(v.getString("text"), box)
            val sealed = sealMessage(contentKey, header, content, sign, next(inputs.getString("messageNonce")))
            assertEquals(v.getString("ciphertext"), hex(sealed.ciphertext))
            assertEquals(v.getString("signature"), hex(sealed.signature))
            assertEquals(content, openMessage(contentKey, header, sealed, devicePublic, verify))
            assertEquals(files(), openFiles(contentKey, header, box))
        }
    }

    // Requirement: E2E-48
    @Test
    fun a_message_opens_only_as_the_one_its_device_signed() {
        val sealed = sealMessage(contentKey, header(), Content.Sticker("wave"), sign)
        assertEquals(Content.Sticker("wave"), openMessage(contentKey, header(), sealed, devicePublic, verify))
        val changes = listOf(
            header().copy(chat = "d"), header().copy(sender = "t"), header().copy(clientId = "m2"),
            header().copy(replyTo = "r"), header().copy(keyNumber = 4), header(revision = 1),
        )
        for (changed in changes) assertNull(openMessage(contentKey, changed, sealed, devicePublic, verify))
        val altered = sealed.ciphertext.copyOf().also { it[20] = (it[20].toInt() xor 1).toByte() }
        assertNull(openMessage(contentKey, header(), Envelope(altered, sealed.signature), devicePublic, verify))
        assertNull(openMessage(contentKey, header(), sealed, ByteArray(32) { 1 }, verify))
    }

    // Requirement: E2E-49
    @Test
    fun only_the_words_the_sticker_and_the_list_are_read_from_a_message() {
        fun opened(json: String): Content? {
            val key = messageKey(contentKey, header().sender, header().clientId)
            return openWithMessageKey(key, header(), sealWithNonce(key, bound(header()), json.encodeToByteArray(), secureRandom))
        }
        assertEquals(Content.Words("a/b \"c\"\n"), opened("""{"v":1,"text":"a\/b \"c\"\n","html":"<b>","box":2}"""))
        assertEquals(Content.Sticker("wave"), opened("""{"v":1,"sticker":"wave","url":"x"}"""))
        assertEquals(Content.Words("x".repeat(16_000)), opened("""{"v":1,"text":"${"x".repeat(16_000)}"}"""))
        val refused = listOf(
            """{"v":2,"text":"a"}""", """{"v":"1","text":"a"}""", """{"text":"a"}""", """{"v":1}""", """{"v":1,"text":1}""",
            """{"v":1,"text":"a","sticker":"wave"}""", """{"v":1,"text":"a","sticker":null}""",
            """{"v":1,"text":"${"x".repeat(16_001)}"}""", """{"v":1,"sticker":"${"x".repeat(65)}"}""",
            """{"v":1,"text":"a"} x""", """{"v":1,"text":a}""", """{'v':1,'text':'a'}""", """{"v":1,"text":"a",}""",
            "[".repeat(100_000), "null", "\"a\"", "",
        )
        for (json in refused) assertNull(json.take(60), opened(json))
    }

    // Requirement: E2E-74, E2E-77
    @Test
    fun a_file_sealed_into_another_opens_as_one_sealed_in_memory() {
        // Three chunks, the last one short.
        val plain = ByteArray(150_000) { (it % 251).toByte() }
        val source = File.createTempFile("plain", null).apply { writeBytes(plain) }
        val out = File.createTempFile("sealed", null)

        val made = sealFile(source, out)

        assertArrayEquals(plain, openBlob(out.readBytes(), made.key, made.sha, made.n))
        source.delete()
        out.delete()
    }

    // Requirement: E2E-79
    @Test
    fun the_key_a_report_carries_opens_the_words_and_not_the_list_of_files() {
        val box = sealFiles(contentKey, header(), files())
        val sealed = sealMessage(contentKey, header(), Content.Words("xấu", box), sign)
        val reported = messageKey(contentKey, header().sender, header().clientId)
        assertEquals(Content.Words("xấu", box), openWithMessageKey(reported, header(), sealed.ciphertext))
        // Bound as the list itself is, so only the key can be what is wrong.
        assertNull(openWithNonce(reported, bound(header()), Base64.getDecoder().decode(box)))
    }

    // Requirement: E2E-98
    @Test
    fun a_list_that_does_not_open_or_is_not_a_list_gives_no_file() {
        assertNull(openFiles(contentKey, header(), "not a box"))
        assertNull(openFiles(contentKey, header(), ""))
        assertNull(openFiles(contentKey, header(), sealList(contentKey, header(), "\"no list\"", secureRandom)))
        assertNull(openFiles(contentKey, header(), sealList(contentKey, header(), "[", secureRandom)))
        val box = sealFiles(contentKey, header(), files())
        for (changed in listOf(header().copy(chat = "d"), header().copy(keyNumber = 4), header(revision = 1))) {
            assertNull(openFiles(contentKey, changed, box))
        }
    }

    // Requirement: E2E-99
    @Test
    fun the_list_is_read_as_the_shared_cases_say() {
        val cases = vectors.getJSONObject("reader").getJSONArray("cases")
        for (i in 0 until cases.length()) {
            val case = cases.getJSONObject(i)
            // Read again by the app's own parser, so that the test's library does not decide what a number is.
            val given = StrictJson.parse(case.toString()) as Map<*, *>
            val read = openFiles(contentKey, header(), sealList(contentKey, header(), StrictJson.write(given["given"]), secureRandom))
            val expected = given["read"]
            assertEquals(case.getString("says"), expected, read?.let { StrictJson.parse(StrictJson.write(it.map(::fileValues))) })
        }
    }

    // Requirement: E2E-99
    @Test
    fun a_list_holds_at_most_the_formats_own_number_of_files() {
        val ceiling = vectors.getJSONObject("reader").getJSONObject("ceiling")
        assertEquals(ceiling.getInt("files"), Ceiling.FILES)
        assertEquals(ceiling.getInt("bytes"), Ceiling.BYTES)
        assertEquals(ceiling.getInt("pixels"), Ceiling.PIXELS)
        assertEquals(ceiling.getInt("frames"), Ceiling.FRAMES)
        assertEquals(ceiling.getInt("framePixels"), Ceiling.FRAME_PIXELS)
        val many = (0..100).map { files()[0].copy(id = "%08d-0000-4000-8000-000000000000".format(it)) }
        val read = openFiles(contentKey, header(), sealFiles(contentKey, header(), many))!!
        assertEquals(many.take(100).map { it.id }, read.map { it.id })
    }

    // no requirement: E2E-75 also asks before saving an app file, which no screen does yet
    @Test
    fun a_received_name_is_cleaned_of_paths_hidden_marks_and_excess() {
        val names = vectors.getJSONArray("names")
        for (i in 0 until names.length()) {
            val pair = names.getJSONArray(i)
            assertEquals(pair.getString(0), pair.getString(1), cleanName(pair.getString(0)))
        }
        val box = sealFiles(contentKey, header(), listOf(files()[0].copy(name = "../a\u202eb.pdf")))
        assertEquals("ab.pdf", openFiles(contentKey, header(), box)!![0].name)
    }

    // no requirement: that both clients make the same bytes; E2E-78 is planned until a screen shows reactions
    @Test
    fun a_reaction_is_the_bytes_of_the_shared_vectors_and_only_an_allowed_one_opens() {
        val v = vectors.getJSONObject("reaction")
        val header = ReactionHeader(
            inputs.getString("chat"), inputs.getString("messageId"), inputs.getString("sender"), inputs.getLong("keyNumber"),
        )
        val emoji = v.getString("emoji")
        assertEquals(v.getString("key"), hex(reactionKey(contentKey, header.reactor, header.messageId)))
        val reaction = sealReaction(contentKey, header, emoji, sign, next(inputs.getString("messageNonce")))
        assertEquals(v.getString("sealed"), hex(reaction.sealed))
        assertEquals(v.getString("signature"), hex(reaction.signature))
        assertEquals(emoji, openReaction(contentKey, header, reaction, devicePublic, verify, listOf(emoji)))
        assertNull(openReaction(contentKey, header, reaction, devicePublic, verify, listOf("❤️")))
        assertNull(openReaction(contentKey, header.copy(messageId = "other"), reaction, devicePublic, verify, listOf(emoji)))
        assertEquals(reaction.sealed.size, sealReaction(contentKey, header, "❤️", sign).sealed.size)
    }

    // Everybody in the chat holds the key a reaction is sealed under, so only the signature says whose it is.
    // Requirement: E2E-78
    @Test
    fun a_reaction_another_device_signed_or_nobody_did_is_not_shown() {
        val header = ReactionHeader(inputs.getString("chat"), inputs.getString("messageId"), inputs.getString("sender"), 3)
        val real = sealReaction(contentKey, header, "👍", sign)
        val forged = SealedReaction(real.sealed, ByteArray(64))
        fun opens(reaction: SealedReaction, device: ByteArray = devicePublic, of: ReactionHeader = header) =
            openReaction(contentKey, of, reaction, device, verify, listOf("👍"))

        assertNull(opens(forged))
        assertNull(opens(real, device = ByteArray(32) { 1 }))
        for (moved in listOf(header.copy(chat = "d"), header.copy(messageId = "m"), header.copy(reactor = "r"), header.copy(keyNumber = 4))) {
            assertNull(opens(real, of = moved))
        }
        assertEquals("👍", opens(real))
    }
}
