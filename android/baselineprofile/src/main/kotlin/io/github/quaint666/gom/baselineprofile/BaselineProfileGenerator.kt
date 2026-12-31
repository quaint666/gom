package io.github.quaint666.gom.baselineprofile

import androidx.benchmark.macro.junit4.BaselineProfileRule
import org.junit.Rule
import org.junit.Test

/** Writes the profile from what a person does first: open the app, see the chats, read one. */
class BaselineProfileGenerator {
    @get:Rule
    val rule = BaselineProfileRule()

    @Test
    fun startAndReadAChat() = rule.collect(packageName = target, includeInStartupProfile = true) {
        pressHome()
        startActivityAndWait()
        toChatList()
        readOneChat()
    }
}
