package io.github.quaint666.gom.core.calls

import io.github.quaint666.gom.core.chats.Conversation
import io.github.quaint666.gom.core.chats.chat
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flowOf
import org.junit.Assert.assertEquals
import org.junit.Test
import org.json.JSONObject

/** Who the app offers to call. */
class PhoneCallsTest {
    private class Calls(override val available: Boolean = true) : PhoneCalls {
        val made = mutableListOf<String>()
        override val shrunk: Flow<ShrunkCall?> = flowOf(null)
        override fun call(conversation: String, name: String, avatar: String?, video: Boolean) { made += "$conversation $name $video" }
        override fun back() = Unit
        override fun end() = Unit
    }

    private fun row(kind: String = "direct", more: JSONObject.() -> Unit = {}): Conversation =
        checkNotNull(Conversation.of(chat("c", "Lan", kind, more)))

    // Requirement: CAL-39
    @Test
    fun only_a_friend_is_called_and_only_by_a_build_with_calls() {
        val calls = Calls()
        calls.call(row())
        calls.call(row { getJSONObject("peer").put("gomId", JSONObject.NULL) })   // not a friend
        calls.call(row { put("peer", JSONObject.NULL) })   // their account is deleted
        calls.call(row("group"))
        assertEquals(listOf("c Lan false"), calls.made)

        val none = Calls(available = false)
        none.call(row())
        assertEquals(emptyList<String>(), none.made)
    }
}
