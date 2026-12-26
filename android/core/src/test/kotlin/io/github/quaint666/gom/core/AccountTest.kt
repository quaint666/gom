package io.github.quaint666.gom.core

import java.io.File
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** Signing in, as far as it needs no screen: what is sent, and what stays on the phone. */
class AccountTest {
    @get:Rule val folder = TemporaryFolder()
    private val server = Server()
    private val seal = testSeal()
    private val cookies by lazy { server.cookies(folder.root, seal) }
    private var webDeleted = false
    private val web = object : WebViewData {
        override fun cookies(origin: String): String? = null
        override fun delete() { webDeleted = true }
    }

    private fun account() = Account(server.http(cookies), cookies, server.kept(folder.root), web, BackupCodes(File(folder.root, "code"), seal))

    @After
    fun stop() = server.close()

    private val session = "Set-Cookie" to "__Host-gom=s1; path=/; secure; httponly; samesite=lax"

    // Requirement: ACC-37
    @Test
    fun the_password_and_the_code_are_not_written_to_the_disk() {
        server.answer(200, """{"id":"u1","backupCode":"ABCDEFGHJKMNPQRSTVWXYZ0"}""", session)

        account().signIn("minh_tam", "a long secret password", "654321")

        val written = folder.root.walk().filter(File::isFile).joinToString("\n") { it.readBytes().decodeToString() }
        assertFalse(written.contains("a long secret password"))
        assertFalse(written.contains("654321"))
        assertFalse(written.contains("ABCDEFGHJKMNPQRSTVWXYZ0"))
    }

    // Requirement: ACC-40
    @Test
    fun a_new_backup_code_is_kept_for_its_owner_until_said_saved_also_over_a_restart() {
        server.answer(200, """{"id":"u1","backupCode":"NEWCODE"}""", session)
        account().signIn("minh_tam", "a long secret password", "old")

        assertEquals("NEWCODE", account().backupCode("u1"))
        assertNull(account().backupCode("someone-else"))
        account().backupCodeSaved()
        assertNull(account().backupCode("u1"))
    }

    // Requirement: ACC-36
    @Test
    fun with_no_sign_in_nothing_is_asked() {
        assertEquals(Account.State.SignedOut, account().state())
        assertEquals(0, server.requests)
    }

    // Requirement: ACC-36
    @Test
    fun a_session_the_server_ended_leaves_no_sign_in_and_no_web_data() {
        cookies.put(SESSION_COOKIE, "s1")
        server.answer(401, """{"error":"ended_by_you","user":"u1"}""")

        assertEquals(Account.State.SignedOut, account().state())
        assertFalse(account().signedIn)
        assertTrue(webDeleted)
    }
}
