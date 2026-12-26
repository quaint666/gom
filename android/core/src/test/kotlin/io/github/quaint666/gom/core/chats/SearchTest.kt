package io.github.quaint666.gom.core.chats

import java.time.Instant
import java.time.ZoneId
import org.junit.Assert.assertEquals
import org.junit.Test

class SearchTest {
    private fun of(row: org.json.JSONObject) = Conversation.of(row)!!

    // Requirement: MSG-28
    @Test
    fun friends_by_name_or_gom_id_come_first_then_groups_then_hidden_ones() {
        val chats = listOf(
            of(chat("a", "Đào")), of(chat("g", "Đạo diễn", "group")), of(chat("h", "Dao cũ") { put("hidden", true) }), of(chat("b", "Minh")),
        )
        val friends = listOf(Person("u9", "dao_hoa", "Hoa", null), Person("u1", "lan_a", "Đào", null), Person("u8", "khac", "Khác", null))

        val found = search("dao", chats, friends) { it.title.orEmpty() }

        assertEquals(listOf("a"), found.directs.map { it.id })
        assertEquals(listOf("dao_hoa"), found.others.map { it.gomId })
        assertEquals(listOf("g"), found.groups.map { it.id })
        assertEquals(listOf("h"), found.hidden.map { it.id })
    }

    // Requirement: MSG-28
    @Test
    fun the_words_of_messages_are_not_searched() {
        val found = search("dinner", listOf(of(chat("a", "Lan") { last(said("dinner?")) })), emptyList()) { it.title.orEmpty() }

        assertEquals(true, found.nothing)
    }

    // no requirement: when "until 8 in the morning" ends
    @Test
    fun a_mute_till_eight_ends_at_the_next_eight_in_the_phones_time() {
        val zone = ZoneId.of("Asia/Ho_Chi_Minh")
        fun till(now: String) = MuteFor.TILL_8.until(Instant.parse(now).toEpochMilli(), zone).toString()

        assertEquals("2026-12-10T01:00:00Z", till("2026-12-09T23:00:00Z"))
        assertEquals("2026-12-11T01:00:00Z", till("2026-12-10T01:00:00Z"))
    }
}
