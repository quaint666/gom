package io.github.quaint666.gom.core.notify

import io.github.quaint666.gom.core.Answer
import io.github.quaint666.gom.core.Failure
import io.github.quaint666.gom.core.live.Timers
import org.json.JSONException
import org.json.JSONObject

/** How long a push service is waited for (NOT-10), as the pages wait (`SUBSCRIBE_WAIT_MS`). */
const val REGISTER_WAIT_MS = 20_000L

private const val PATH = "/api/push/fcm"

/** What the server says of this device (`GET /api/push`). */
sealed interface PushServer {
    /** It sends no push at all. */
    data object Off : PushServer

    data class Device(val on: Boolean, val level: String) : PushServer
}

/** What the answer of `GET /api/push` says; null when the server did not say. */
fun pushServer(answer: Answer): PushServer? {
    if (answer.status == 404) return PushServer.Off
    if (!answer.ok) return null
    return try {
        val said = JSONObject(answer.body)
        PushServer.Device(said.getBoolean("subscribed"), said.getString("level"))
    } catch (_: JSONException) {
        null
    }
}

/** What Settings shows of this phone's notifications. */
sealed interface PushCard {
    /** It cannot get them: words and no switch (NOT-15); [noService]: the phone has no push service (NOT-10). */
    data class Unavailable(val noService: Boolean) : PushCard

    /** Android blocks them and none are set up: words, a way to Android's settings, no switch (NOT-15, 21). */
    data object Blocked : PushCard

    /** The switch and the level; [blocked] and [channelOff] are said under it (NOT-21), and [bubblesOff] (NOT-30). */
    data class Switch(val on: Boolean, val level: String, val blocked: Boolean, val channelOff: Boolean,
        val bubblesOff: Boolean = false) : PushCard
}

/** What has to happen before notifications can be turned on. */
enum class PushStep { READY, ASK, DENIED }

/** Notifications for this device (NOT-1): [ask] sends a request (method, path, body) to Gom and blocks. */
class PushSetting(private val phone: PhoneNotices, private val timers: Timers, private val ask: (String, String, String?) -> Answer) {

    /** Null when the server did not say. Blocks. */
    fun read(): PushServer? = pushServer(ask("GET", "/api/push", null)).also { if (it is PushServer.Device) phone.level(it.level) }

    fun card(server: PushServer): PushCard {
        if (!phone.available || server !is PushServer.Device) return PushCard.Unavailable(noService = false)
        if (!phone.service) return PushCard.Unavailable(noService = true)
        val blocked = !phone.allowed() && !phone.canAsk()
        if (blocked && !server.on) return PushCard.Blocked
        return PushCard.Switch(server.on, server.level, blocked, phone.channelOff(), phone.bubblesOff())
    }

    /**
     * Whether the chat list offers to turn them on (NOT-1): they can work here and are not on. The server saying they are on, with
     * the phone holding no address any more, is a registration that was lost. Android having refused them leaves nothing to offer.
     */
    fun offers(server: PushServer): Boolean = phone.available && phone.service && server is PushServer.Device &&
        (!server.on || phone.id() == null) && (phone.allowed() || phone.canAsk())

    /** Asked only by the tap that turns notifications on, never by looking (NOT-21). */
    fun step(): PushStep = when {
        phone.allowed() -> PushStep.READY
        phone.canAsk() -> PushStep.ASK
        else -> PushStep.DENIED
    }

    /** Asks for the phone's push address; [done] hears once, with null after [REGISTER_WAIT_MS] without an answer (NOT-10). */
    fun registration(done: (String?) -> Unit) {
        val lock = Any()
        var told = false
        var wait: AutoCloseable? = null
        fun tell(id: String?) {
            synchronized(lock) {
                if (told) return
                told = true
            }
            wait?.close()
            done(id)
        }
        wait = timers.later(REGISTER_WAIT_MS) { tell(null) }
        phone.register(::tell)
    }

    /** Tells the server this phone's address and level. Null when it took them. Blocks. */
    fun save(id: String, level: String): Failure? {
        // video and screen: without them the server offers this phone voice only, and no shared screen (CAL-11).
        val body = JSONObject().put("token", id).put("level", level).put("video", true).put("screen", true)
        val answer = ask("PUT", PATH, body.toString())
        if (!answer.ok) return Failure.of(answer)
        phone.level(level)
        return null
    }

    /** The server first: a phone it still sends to must keep its address when it cannot be told. Blocks. */
    fun off(): Failure? {
        val answer = ask("DELETE", PATH, null)
        if (!answer.ok) return Failure.of(answer)
        phone.unregister()
        return null
    }

    /** The phone was given another address: where notifications are on, the server is told. Blocks. */
    fun renew(id: String) {
        val server = read()
        if (server is PushServer.Device && server.on) save(id, server.level)
    }
}
