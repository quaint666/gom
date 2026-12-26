package io.github.quaint666.gom.core.e2e

import io.github.quaint666.gom.core.Answer
import io.github.quaint666.gom.core.items
import io.github.quaint666.gom.core.millis
import io.github.quaint666.gom.core.number
import io.github.quaint666.gom.core.text
import java.util.Base64
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/** The newest step that added this device: where it joins when it is not in the group. */
class Welcome(val number: Long, val welcome: ByteArray)

/** The newest start again of a chat's keys, at [number], and the device that made it. */
class ServerRestart(val number: Long, val device: String)

/**
 * A chat's keys as `GET /api/keys/chats/{id}` gives them. [steps] are the commits after the number asked from, in order; null is a
 * new start, which no commit leads to. [from]: the first number the caller is given steps after; [stale]: a step is needed before
 * anything is sealed.
 */
class ServerChat(val suite: Int?, val number: Long, val groupInfo: ByteArray?, val steps: List<ByteArray?>, val welcome: Welcome?,
    val people: List<ChatPerson>, val stepAt: Long?, val from: Long = 1, val stale: Boolean = false, val restart: ServerRestart? = null)

/**
 * A step of this device, as the server takes it. [unusable]: devices whose key package could not be used (E2E-71). [people]: who a
 * group's keys are for after it; null in a one-to-one chat. [restart]: a new start of the keys, with no commit (E2E-100).
 */
class NewStep(val suite: Int, val commit: ByteArray?, val groupInfo: ByteArray, val devices: List<String>, val welcome: ByteArray? = null,
    val added: List<String> = emptyList(), val unusable: List<String> = emptyList(), val people: List<String>? = null,
    val restart: Boolean = false)

/** [LOST]: another device's step got that number first. [FAILED]: no answer to judge by. */
enum class StepAnswer { TAKEN, LOST, FAILED }

interface KeyServer {
    /** Null when there is no answer that can be read. */
    fun read(chat: String, after: Long): ServerChat?

    fun step(chat: String, number: Long, step: NewStep): StepAnswer
}

/** The server's key API over [send], a request on Gom with a JSON body or none. Blocks: never on the main thread. */
class HttpKeyServer(private val send: (method: String, path: String, json: String?) -> Answer) : KeyServer {

    override fun read(chat: String, after: Long): ServerChat? {
        val answer = send("GET", "/api/keys/chats/${safe(chat)}?after=$after", null)
        if (!answer.ok) return null
        return try {
            parse(JSONObject(answer.body))
        } catch (_: JSONException) {
            null
        } catch (_: IllegalArgumentException) {
            null
        }
    }

    override fun step(chat: String, number: Long, step: NewStep): StepAnswer {
        val body = JSONObject().put("suite", step.suite).put("groupInfo", encode(step.groupInfo)).put("devices", JSONArray(step.devices))
        step.commit?.let { body.put("commit", encode(it)) }
        step.welcome?.let { body.put("welcome", encode(it)).put("added", JSONArray(step.added)) }
        if (step.unusable.isNotEmpty()) body.put("unusable", JSONArray(step.unusable))
        step.people?.let { body.put("people", JSONArray(it)) }
        if (step.restart) body.put("restart", true)
        val answer = send("PUT", "/api/keys/chats/${safe(chat)}/steps/$number", body.toString())
        return when {
            answer.ok -> StepAnswer.TAKEN
            answer.error == "step_taken" -> StepAnswer.LOST
            else -> StepAnswer.FAILED
        }
    }

    /** This device's key package, with which the others add it while it is away. False when the server did not take it. */
    fun publish(keyPackage: ByteArray): Boolean =
        send("PUT", "/api/keys/package", JSONObject().put("keyPackage", encode(keyPackage)).toString()).ok

    internal fun parse(body: JSONObject): ServerChat? {
        val number = body.number("number") ?: return null
        val people = body.optJSONArray("people")?.objects()?.map(::person) ?: return null
        val welcome = body.optJSONObject("welcome")?.let { w ->
            val at = w.number("number")
            val bytes = w.text("welcome")
            if (at == null || bytes == null) null else Welcome(at, decode(bytes))
        }
        val steps = body.optJSONArray("steps")?.objects()?.map { step ->
            step.text("commit")?.takeUnless { step.opt("restart") == true }?.let(::decode)
        }.orEmpty()
        val restart = body.optJSONObject("restart")?.let { r ->
            val at = r.number("number")
            val device = r.text("device")
            if (at == null || device == null) null else ServerRestart(at, device)
        }
        return ServerChat(body.number("suite")?.toInt(), number, body.text("groupInfo")?.let(::decode), steps, welcome, people,
            body.text("stepAt")?.let(::millis), body.number("from") ?: 1, body.opt("stale") == true, restart)
    }

    private fun person(json: JSONObject): ChatPerson {
        val devices = json.optJSONArray("devices")?.objects()?.map(::device).orEmpty()
        return ChatPerson(json.getString("id"), json.text("accountKey"),
            json.optJSONArray("retiredKeys")?.objects()?.mapNotNull { it.text("publicKey") }.orEmpty(), devices,
            json.text("encryptionKey"), json.text("encryptionCertificate"),
            json.optJSONArray("lacks")?.items()?.mapNotNull(::range).orEmpty())
    }

    /** A one-to-one chat's lacks are numbers, a group's `[first, last]` ranges of them. */
    private fun range(part: Any): LongRange? = when (part) {
        is Number -> part.toLong()..part.toLong()
        is JSONArray -> {
            val first = part.opt(0) as? Number
            val last = part.opt(1) as? Number
            if (first == null || last == null) null else first.toLong()..last.toLong()
        }
        else -> null
    }

    private fun device(json: JSONObject) = PublicDevice(json.getString("id"), decode(json.getString("publicKey")),
        decode(json.getString("certificate")), json.opt("live") == true, json.text("keyPackage")?.let(::decode),
        json.opt("wanted") != false)

    /** The people who have left a group, for checking what they said there and nothing else (E2E-36). Null: no answer. */
    fun former(chat: String): List<ChatPerson>? {
        val answer = send("GET", "/api/keys/chats/${safe(chat)}/former", null)
        if (!answer.ok) return null
        return try {
            JSONObject(answer.body).optJSONArray("former")?.objects()?.map(::formerPerson)
        } catch (_: JSONException) {
            null
        } catch (_: IllegalArgumentException) {
            null
        }
    }

    /** Their key of the day is only the server's word too, so it is judged as a replaced one is (E2E-63). */
    private fun formerPerson(json: JSONObject): ChatPerson {
        val retired = json.optJSONArray("retiredKeys")?.objects()?.mapNotNull { it.text("publicKey") }.orEmpty()
        return ChatPerson(json.getString("id"), null, retired + listOfNotNull(json.text("accountKey")),
            json.optJSONArray("devices")?.objects()?.map(::device).orEmpty())
    }

    private fun JSONArray.objects(): List<JSONObject> = items().filterIsInstance<JSONObject>()

    private fun encode(bytes: ByteArray) = Base64.getEncoder().encodeToString(bytes)

    private fun decode(text: String): ByteArray = Base64.getDecoder().decode(text)

    private fun safe(id: String) = id.filter { it.isLetterOrDigit() || it == '-' }
}
