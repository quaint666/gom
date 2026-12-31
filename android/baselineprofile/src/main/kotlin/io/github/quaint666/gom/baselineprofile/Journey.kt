package io.github.quaint666.gom.baselineprofile

import androidx.benchmark.macro.MacrobenchmarkScope
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.Direction
import androidx.test.uiautomator.Until

/** How long a screen is waited for. */
private const val WAIT_MS = 15_000L

/** A value given to the run: -Pandroid.testInstrumentationRunnerArguments.<name>=<value>. */
fun argument(name: String): String =
    requireNotNull(InstrumentationRegistry.getArguments().getString(name)) { "the run needs the argument $name" }

/** The package of the build under test, which differs by flavour. */
val target: String get() = argument("targetAppId")

/** Signs in if the app shows its door, and waits for the chat named `chat` in the list. */
fun MacrobenchmarkScope.toChatList() {
    val chat = By.text(argument("chat"))
    val field = By.clazz("android.widget.EditText")
    check(device.wait(Until.hasObject(field), WAIT_MS / 3) == true || device.hasObject(chat)) { "neither the sign-in screen nor the chat list came" }
    if (!device.hasObject(chat)) {
        val (id, password) = device.findObjects(field)
        id.text = argument("gomId")
        // Enter goes to the field with the cursor: filling a field does not put it there.
        password.click()
        password.text = argument("password")
        device.pressEnter()
    }
    check(device.wait(Until.hasObject(chat), WAIT_MS) == true) { "the chat list did not come" }
}

/** Opens the chat, reads back through it and returns to the list. */
fun MacrobenchmarkScope.readOneChat() {
    device.findObject(By.text(argument("chat"))).click()
    check(device.wait(Until.hasObject(By.text(argument("line"))), WAIT_MS) == true) { "the chat did not open" }
    repeat(3) {
        device.findObject(By.scrollable(true))?.scroll(Direction.UP, 1f)
        device.waitForIdle()
    }
    device.pressBack()
    device.wait(Until.hasObject(By.text(argument("chat"))), WAIT_MS)
}
