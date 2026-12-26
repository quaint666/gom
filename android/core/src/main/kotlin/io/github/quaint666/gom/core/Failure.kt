package io.github.quaint666.gom.core

import io.github.quaint666.gom.shared.Words

/** Why a request did not do what was asked: the server's code, or "network", "server", "unauthorized" or "unknown". */
data class Failure(val code: String, val retryAfter: Int? = null) {
    companion object {
        fun of(answer: Answer): Failure = Failure(
            when {
                answer.status == 0 -> "network"
                else -> answer.error ?: when {
                    answer.status == 401 -> "unauthorized"
                    answer.status >= 500 -> "server"
                    else -> "unknown"
                }
            },
            answer.retryAfter,
        )
    }
}

/** What the pages say for [failure] (`Scripts/text.ts`), for the codes the app's screens can get (UX-17). */
fun Words.say(failure: Failure): String = when (failure.code) {
    "network" -> errors.network
    "server" -> errors.server
    "invalid_credentials" -> errors.invalidCredentials
    "code_required" -> errors.codeRequired
    "invalid_code" -> errors.invalidCode
    "sign_in_closed" -> errors.signInClosed
    "too_many_attempts" -> failure.retryAfter.let { wait ->
        when {
            wait == null -> errors.tooManyAttempts
            wait < 60 -> errors.tooManyAttemptsWait(wait)
            else -> errors.tooManyAttemptsMinutes((wait + 59) / 60)
        }
    }
    else -> errors.other
}
