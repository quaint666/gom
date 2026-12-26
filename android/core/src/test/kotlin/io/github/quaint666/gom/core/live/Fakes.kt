package io.github.quaint666.gom.core.live

/** Time a test moves by hand. */
class FakeTimers : Timers {
    private class Task(val at: Long, val run: () -> Unit) {
        var stopped = false
    }

    private var time = 0L
    private val tasks = mutableListOf<Task>()

    override fun now() = time

    override fun later(ms: Long, task: () -> Unit): AutoCloseable {
        val added = Task(time + ms, task)
        tasks.add(added)
        return AutoCloseable { added.stopped = true }
    }

    /** Lets [ms] pass, running what falls due, in order. */
    fun pass(ms: Long) {
        val end = time + ms
        while (true) {
            val due = tasks.filter { !it.stopped && it.at <= end }.minByOrNull { it.at } ?: break
            tasks.remove(due)
            time = due.at
            due.run()
        }
        time = end
    }
}
