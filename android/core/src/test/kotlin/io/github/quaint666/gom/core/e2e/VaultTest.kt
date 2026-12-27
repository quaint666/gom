package io.github.quaint666.gom.core.e2e

import java.util.Base64
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** What is kept on the server for a person's other devices, against bytes made by the web's own code and libraries. */
class VaultTest {
    private fun bytes(text: String) = Base64.getDecoder().decode(text)

    private val backup = ByteArray(32) { 5 }
    private val nonce: Random = { n -> ByteArray(n) { 9 } }
    private val row = bytes("CQkJCQkJCQkJCQkJ1I4it3jgetu4R5Ep9DrBhTLYwh/SspNdqpFNi8rOPkdy/knmsZmu0MZNy7A82F9w")
    private val pin = bytes("CQkJCQkJCQkJCQkJqKtO1QbFR/7ecsAb0RHk9FCtrH680PB4l+I4+ajlGyWOS1WJYXjN6foxFiKH/OP/QRtoK3LmzqP0QbIYLsxhiqBud8Y53x20oXkfYuV/" +
        "b01p2xqYPWU5xYKr")

    // Requirement: E2E-32
    @Test
    fun a_content_key_is_sealed_as_the_web_seals_it_and_opens_for_its_own_number_only() {
        assertArrayEquals(row, sealRow(backup, "person-a", "chat-1", 3, ByteArray(32) { 7 }, nonce))
        assertArrayEquals(ByteArray(32) { 7 }, openRow(backup, "person-a", "chat-1", 3, row))
        assertNull(openRow(backup, "person-a", "chat-1", 4, row))
    }

    // Requirement: E2E-60
    @Test
    fun a_pin_the_web_sealed_opens_and_one_about_someone_else_does_not() {
        assertEquals(Pin("a2V5", verified = true, earlier = listOf("b2xk"), mark = 2, chat = "chat-1"),
            openPin(backup, "person-a", "person-b", pin))
        assertNull(openPin(backup, "person-a", "person-c", pin))
    }

    // Requirement: E2E-60
    @Test
    fun an_older_copy_from_the_server_does_not_take_a_mark_away() {
        val marked = Pin("key", verified = true, mark = 1)

        assertEquals(true, merge(marked, Pin("key")).verified)
        assertEquals(false, merge(marked, Pin("key", mark = 2)).verified)
    }

    // Requirement: E2E-57
    @Test
    fun both_sides_read_the_number_the_web_shows() {
        val (a, b) = Side("person-a", "a2V5QQ==") to Side("person-b", "a2V5Qg==")
        val web = "99341 09761 46711 56813 25270 22850 46378 55979 62469 53596 69114 71729"

        assertEquals(web, safetyNumber(a, b))
        assertEquals(web, safetyNumber(b, a))
    }

    // Requirement: E2E-54
    @Test
    fun earlier_keys_go_only_under_a_key_certified_by_the_pinned_account_key() {
        val account = Base64.getEncoder().encodeToString("account".encodeToByteArray())
        val published = Base64.getEncoder().encodeToString("encryption".encodeToByteArray())
        val verify: Verify = { key, message, signature -> signature.contentEquals(sha256(key + message)) }
        val certificate = Base64.getEncoder().encodeToString(sha256("account".encodeToByteArray() + encryptionKeyClaim("person-b", published)))
        val person = ChatPerson("person-b", account, emptyList(), emptyList(), published, certificate)

        assertArrayEquals("encryption".encodeToByteArray(), givable(person, Pin(account), verify))
        assertNull(givable(person, Pin(Base64.getEncoder().encodeToString("another".encodeToByteArray())), verify))
        // An account key that replaced one this device had seen (E2E-56).
        assertNull(givable(person, Pin(account, earlier = listOf("old")), verify))
    }

    // no requirement: the seed of the account's encryption key, as the web derives it (the Rust test makes the key from it)
    @Test
    fun the_encryption_key_is_made_from_the_same_seed_as_the_webs() {
        assertArrayEquals(bytes("okOEDBCb3/rP5kXX2s9/1UsySnfDGFLqJWKH88WyzgA="), encryptionSeed(ByteArray(32) { 1 }))
    }
}
