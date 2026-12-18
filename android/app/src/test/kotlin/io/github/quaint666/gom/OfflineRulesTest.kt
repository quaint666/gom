package io.github.quaint666.gom

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** The offline screen's rules are the web page's (`offline.js`: 1, 5, 15, then every 60 s; 502, 503, 504 and 530 mean the server is away). */
class OfflineRulesTest {
    // Requirement: PLT-17
    @Test fun the_steps_are_1_5_15_and_then_60_for_ever() {
        assertEquals(listOf(1, 5, 15, 60, 60, 60), (0..5).map { OfflineRules.waitFor(it) })
        assertEquals(60, OfflineRules.waitFor(1000))
        assertEquals(1, OfflineRules.waitFor(-3))
    }

    // Requirement: PLT-17
    @Test fun only_what_a_proxy_says_with_the_server_away_is_away() {
        for (status in listOf(502, 503, 504, 530)) assertTrue("$status", OfflineRules.isAway(status))
        for (status in listOf(200, 301, 401, 403, 404, 429, 500, 501, 521, 522)) assertFalse("$status", OfflineRules.isAway(status))
    }

    // Requirement: PLT-7
    @Test fun a_prefetch_is_told_apart_by_its_header_in_any_case_and_a_page_the_person_opened_is_not() {
        assertTrue(OfflineRules.isPrefetch(mapOf("Sec-Purpose" to "prefetch")))
        assertTrue(OfflineRules.isPrefetch(mapOf("sec-purpose" to "prefetch;anonymous-client-ip")))
        assertTrue(OfflineRules.isPrefetch(mapOf("Purpose" to "Prefetch", "Accept" to "text/html")))
        assertFalse(OfflineRules.isPrefetch(mapOf("Accept" to "text/html", "Upgrade-Insecure-Requests" to "1")))
        assertFalse(OfflineRules.isPrefetch(mapOf("Sec-Purpose" to "prerender")))
        assertFalse(OfflineRules.isPrefetch(mapOf("Referer" to "https://gom.test/prefetch")))   // the word in another header is nothing
        assertFalse(OfflineRules.isPrefetch(emptyMap()))
        assertFalse(OfflineRules.isPrefetch(null))
    }

    // Requirement: PLT-17
    @Test fun no_network_is_one_case_and_a_network_with_no_answer_the_other() {
        assertEquals(OfflineRules.Cause.NETWORK, OfflineRules.causeOf(false))
        assertEquals(OfflineRules.Cause.SERVER, OfflineRules.causeOf(true))
    }

    // Requirement: PLT-17
    @Test fun a_failure_is_held_until_the_load_that_ends_takes_it_even_when_it_came_before_the_load_started() {
        val outcome = LoadOutcome()
        outcome.fail()   // an HTTP error: told before the page starts
        assertTrue(outcome.end())
        assertFalse(outcome.end())   // the next load starts clean
        assertFalse(LoadOutcome().end())
        outcome.fail(); outcome.fail()
        assertTrue(outcome.end())
        assertFalse(outcome.end())
    }

    // Requirement: PLT-17
    @Test fun the_steps_are_the_web_pages() {
        // offline.js: const STEPS = [1, 5, 15, 60]; const AWAY = [502, 503, 504, 530]
        val js = java.io.File("../../src/Gom.Web/wwwroot/offline.js").readText()
        assertTrue(js.contains("const STEPS = [${OfflineRules.STEPS.joinToString(", ")}];"))
        assertTrue(js.contains("const AWAY = [${OfflineRules.AWAY.sorted().joinToString(", ")}];"))
    }
}
