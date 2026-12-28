package io.github.quaint666.gom.core.share

import io.github.quaint666.gom.ShareSource
import io.github.quaint666.gom.SharedFile
import io.github.quaint666.gom.Shares
import io.github.quaint666.gom.core.Answer
import io.github.quaint666.gom.core.Failure
import io.github.quaint666.gom.core.Kept
import io.github.quaint666.gom.core.chats.Conversation
import io.github.quaint666.gom.core.chats.chat
import io.github.quaint666.gom.core.chats.last
import io.github.quaint666.gom.core.chats.said
import io.github.quaint666.gom.core.e2e.ReadableWords
import java.io.ByteArrayInputStream
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** Where a share may go, what goes there, and which chats Android is told of. */
class ShareIntoTest {
    @get:Rule val folder = TemporaryFolder()

    private var encryption: Boolean? = false
    private var keys = Answer(200, """{"number":0}""")

    private fun of(row: JSONObject) = Conversation.of(row)!!
    private fun at(time: String): JSONObject.() -> Unit = { last(said("x", at = time)) }

    private val kept by lazy { Kept(folder.newFolder("kept")) }
    private val shares by lazy { Shares(folder.newFolder("shares")) }
    private val added = mutableListOf<SharedFile>()

    private fun readable(vararg chats: Conversation) =
        ReadableWords(kept, { encryption }, { id -> chats.firstOrNull { it.id == id } }) { keys }

    private fun share(words: String) {
        shares.receive(words, listOf(ShareSource("a.jpg", "image/jpeg") { ByteArrayInputStream("A".toByteArray()) }))
    }

    private fun targets(chats: List<Conversation>, owner: Boolean = false) =
        shareTargets(chats, owner, kept::isSealed, readable(*chats.toTypedArray())).map { it.id }

    // Requirement: PLT-51
    @Test
    fun the_chats_offered_are_those_one_can_write_in_newest_first_without_the_hidden_ones() {
        val chats = listOf(
            of(chat("a", "Gom", "announce", at("2026-12-05T09:00:00+00:00"))),
            of(chat("old", more = at("2026-12-01T09:00:00+00:00"))),
            of(chat("hidden") { put("hidden", true) }),
            of(chat("gone") { put("peer", JSONObject().put("deleted", true)) }),
            of(chat("new", "Nhà", "group", at("2026-12-03T09:00:00+00:00"))),
        )

        assertEquals(listOf("new", "old"), targets(chats))
        assertEquals(listOf("a", "new", "old"), targets(chats, owner = true))
    }

    // Requirement: E2E-38
    @Test
    fun a_chat_known_to_be_encrypted_is_not_offered() {
        encryption = true
        kept.keepSealed("keyed")

        assertEquals(listOf("plain"), targets(listOf(of(chat("d")), of(chat("keyed", "Nhà", "group")), of(chat("plain", "Lớp", "group")))))
    }

    // Requirement: PLT-51
    @Test
    fun a_phone_that_holds_its_keys_is_offered_the_encrypted_chats_too() {
        encryption = true
        kept.keepSealed("keyed")
        val chats = listOf(of(chat("d", more = at("2026-12-02T09:00:00+00:00"))), of(chat("keyed", "Nhà", "group")))

        assertEquals(listOf("d", "keyed"), shareTargets(chats, false, kept::isSealed, readable(*chats.toTypedArray()), true).map { it.id })
    }

    // Requirement: PLT-51
    @Test
    fun it_is_said_only_where_a_chat_is_left_off_for_want_of_keys() {
        encryption = true
        val sealed = listOf(of(chat("d")))
        fun need(chats: List<Conversation>, seals: Boolean) =
            someNeedKeys(chats, false, kept::isSealed, readable(*chats.toTypedArray()), seals)

        assertEquals(true, need(sealed, false))
        assertEquals(false, need(sealed, true))
        assertEquals(false, need(emptyList(), false))
    }

    // Requirement: PLT-10
    @Test
    fun a_share_goes_into_an_encrypted_chat_from_a_phone_that_can_seal_it() {
        encryption = true
        share("bí mật")

        val done = handOver(shares, "d", readable(of(chat("d"))), seals = true) { added.add(it) }

        assertEquals(HandOver.Done("bí mật"), done)
        assertEquals(listOf("a.jpg"), added.map { it.name })
    }

    // Requirement: E2E-38
    @Test
    fun nothing_goes_while_it_is_not_known_whether_a_chat_takes_readable_things() {
        encryption = true
        keys = Answer(0, "")
        share("bí mật")

        val done = handOver(shares, "g", readable(of(chat("g", "Nhà", "group"))), seals = true) { added.add(it) }

        assertEquals(HandOver.Refused(Failure("network")), done)
        assertEquals(emptyList<SharedFile>(), added)
    }

    // Requirement: PLT-10
    @Test
    fun the_files_and_words_go_to_a_chat_that_takes_them_and_the_share_is_over() {
        share("xem")

        val done = handOver(shares, "d", readable(of(chat("d")))) { added.add(it) }

        assertEquals(HandOver.Done("xem"), done)
        assertEquals(listOf("a.jpg"), added.map { it.name })
        assertNull(shares.held())
    }

    // Requirement: E2E-38
    @Test
    fun nothing_of_a_share_goes_into_an_encrypted_chat() {
        encryption = true
        share("bí mật")

        val done = handOver(shares, "d", readable(of(chat("d")))) { added.add(it) }

        assertEquals(HandOver.Refused(Failure("chat_encrypted")), done)
        assertEquals(emptyList<SharedFile>(), added)
        assertNotNull(shares.held())
    }

    // Requirement: E2E-38
    @Test
    fun nothing_of_a_share_goes_into_a_group_the_server_cannot_be_asked_about() {
        encryption = true
        keys = Answer(0, "")
        share("bí mật")

        val done = handOver(shares, "g", readable(of(chat("g", "Nhà", "group")))) { added.add(it) }

        assertEquals(HandOver.Refused(Failure("network")), done)
        assertEquals(emptyList<SharedFile>(), added)
    }

    // Requirement: PLT-10
    @Test
    fun a_share_that_arrives_while_the_last_is_put_away_stays() {
        share("một")

        handOver(shares, "d", readable(of(chat("d")))) { share("hai") }

        assertEquals("hai", shares.held()?.text)
    }

    // Requirement: PLT-53
    @Test
    fun a_hidden_chat_or_one_with_hidden_words_is_never_a_shortcut() {
        val chats = listOf(of(chat("h") { put("hidden", true) }), of(chat("w") { put("wordsHidden", true) }),
            of(chat("old", "Ân", more = at("2026-12-01T09:00:00+00:00"))), of(chat("new", "Bảo", more = at("2026-12-02T09:00:00+00:00"))))

        val shortcuts = shortcutsOf(chats, listOf(chats[2])) { it.title.orEmpty() }

        assertEquals(listOf(ChatShortcut("new", "Bảo", false), ChatShortcut("old", "Ân", true)), shortcuts)
    }

    // Requirement: PLT-10
    @Test
    fun shared_words_follow_what_was_typed_and_are_cut_to_a_messages_length() {
        assertEquals("chào", joined("", "chào", 100))
        assertEquals("này\nchào", joined("này", "chào", 100))
        assertEquals("này", joined("này", "  ", 100))
        assertEquals("abc", joined("", "abcdef", 3))
        assertEquals("ab", joined("", "ab😀", 3))
    }
}
