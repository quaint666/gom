package io.github.quaint666.gom.core.screens

import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.performTextInput
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Rule
import org.junit.Test

/** The cards about one's own account, against a server on the phone. */
class AccountNoticesTest {
    @get:Rule val screen = createComposeRule()
    private val phone = Phone()
    private val server get() = phone.server
    private var toPassword = 0

    @Before
    fun signedIn() {
        phone.cookies.put("__Host-gom", "s1")
    }

    @After
    fun stop() = phone.close()

    private fun open(kind: String) {
        server.route("GET /api/me/notices", 200, """[{"id":"n1","kind":"$kind","device":"Old laptop","at":"2026-12-01T08:00:00Z"}]""")
        val gom = phone.gom()
        screen.setContent { GomLook("en", "ngoc") { AccountNotices(gom, told = 0) { toPassword++ } } }
        screen.waitUntil(10_000) { screen.onAllNodes(hasText(if (kind == "sign_in") "Not me" else "OK")).fetchSemanticsNodes().isNotEmpty() }
    }

    private fun gone() = screen.waitUntil(10_000) { screen.onAllNodes(hasText("OK")).fetchSemanticsNodes().isEmpty() }

    // Requirement: ACC-28
    @Test
    fun a_change_of_the_password_is_told_until_dismissed() {
        server.route("POST /api/me/notices/n1/ok", 204)
        open("password_changed")

        screen.press("OK", scroll = false)

        gone()
        assertEquals(1, server.sent("POST /api/me/notices/n1/ok").size)
    }

    // Requirement: ACC-25, ACC-26
    @Test
    fun it_was_me_clears_the_card_of_a_new_sign_in() {
        server.route("POST /api/me/notices/n1/ok", 204)
        open("sign_in")

        screen.press("It was me", scroll = false)

        screen.waitUntil(10_000) { screen.onAllNodes(hasText("Not me")).fetchSemanticsNodes().isEmpty() }
    }

    // Requirement: ACC-26
    @Test
    fun not_me_takes_the_password_ends_the_sign_in_and_leads_to_changing_it() {
        server.route("POST /api/me/notices/n1/not-me", 204)
        open("sign_in")

        screen.press("Not me", scroll = false)
        screen.field("Password").performTextInput("the old long password")
        screen.press("Sign that device out", scroll = false)

        screen.waitUntil(10_000) { toPassword == 1 }
        assertEquals("the old long password", JSONObject(server.sent("POST /api/me/notices/n1/not-me").single()).getString("password"))
    }
}
