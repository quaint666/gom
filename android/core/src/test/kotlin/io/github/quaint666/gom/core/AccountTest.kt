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

    private var copiesOf: String? = null
    private var wiped = false
    private var me: String? = null
    private val copies = object : Copies {
        override fun belongTo(user: String) { copiesOf = user }
        override fun wipe() { wiped = true }
        override fun keepMe(body: String) { me = body }
        override fun keptMe() = me
    }

    private fun account() = Account(server.http(cookies), cookies, server.kept(folder.root), web, BackupCodes(File(folder.root, "code"), seal), copies)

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
        assertTrue(wiped)
    }

    // no requirement: sign-out removing the phone's copies (MSG-65 of the native plan), in the requirements with the chat screen
    @Test
    fun signing_out_removes_the_copies_and_a_sign_out_not_taken_keeps_them() {
        cookies.put(SESSION_COOKIE, "s1")
        server.answer(503)
        account().signOut()
        assertFalse(wiped)

        server.answer(204)
        account().signOut()

        assertTrue(wiped)
    }

    // no requirement: the copies of one person at a time (MSG-65 of the native plan), in the requirements with the chat screen
    @Test
    fun a_session_that_ran_out_keeps_the_copies_for_whoever_signs_in_to_claim() {
        cookies.put(SESSION_COOKIE, "s1")
        server.answer(401, """{"error":"unauthorized"}""")
        account().state()
        assertFalse(wiped)

        cookies.put(SESSION_COOKIE, "s2")
        server.answer(200, """{"id":"u2","gomId":"lan","displayName":"Lan"}""")
        account().state()

        assertEquals("u2", copiesOf)
    }

    // Requirement: MSG-62
    @Test
    fun who_is_signed_in_is_known_again_without_the_server_but_only_a_member() {
        cookies.put(SESSION_COOKIE, "s1")
        server.answer(200, """{"id":"u1","gomId":"minh_tam","displayName":"Minh","standing":"member"}""")
        account().state()
        assertEquals("minh_tam", account().keptMe()?.gomId)

        server.answer(200, """{"id":"u1","gomId":"minh_tam","displayName":"Minh","standing":"member","termsNeeded":true}""")
        account().state()
        assertNull(account().keptMe())

        cookies.put(SESSION_COOKIE, null)
        me = """{"id":"u1","gomId":"minh_tam","displayName":"Minh","standing":"member"}"""
        assertNull(account().keptMe())
    }

    // Requirement: ACC-41
    @Test
    fun signing_out_leaves_no_backup_code_and_says_so_to_who_holds_more() {
        cookies.put(SESSION_COOKIE, "s1")
        server.answer(204)
        val account = account()
        var told = false
        account.onWiped = { told = true }
        account.keepBackupCode("u1", "NEWCODE")

        account.signOut()

        assertNull(account.backupCode("u1"))
        assertTrue(wiped)
        assertTrue(told)
    }

    // Requirement: ACC-41
    @Test
    fun a_deleted_account_leaves_nothing_of_the_person() {
        cookies.put(SESSION_COOKIE, "s1")
        val account = account()
        account.keepBackupCode("u1", "NEWCODE")

        account.deleted()

        assertFalse(account.signedIn)
        assertNull(account.backupCode("u1"))
        assertTrue(webDeleted)
        assertTrue(wiped)
    }

    // Requirement: ACC-41
    @Test
    fun a_session_the_person_ended_leaves_no_backup_code() {
        cookies.put(SESSION_COOKIE, "s1")
        server.answer(401, """{"error":"ended_by_you","user":"u1"}""")
        val account = account()
        account.keepBackupCode("u1", "NEWCODE")

        account.state()

        assertNull(account.backupCode("u1"))
    }

    // Requirement: E2E-18
    @Test
    fun a_recovery_key_typed_as_a_password_is_not_sent() {
        val key = List(16) { "AB12" }.joinToString("-")

        val answer = account().signIn("minh_tam", " $key ")

        assertEquals("recovery_key", (answer as Account.SignIn.Refused).failure.code)
        assertEquals(0, server.requests)
    }
}
