package io.github.quaint666.gom.core.owner

import io.github.quaint666.gom.core.Failure
import io.github.quaint666.gom.core.GomHttp
import io.github.quaint666.gom.core.items
import io.github.quaint666.gom.core.text
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/** A link given out for joining: [status] is active, full, revoked or expired; [group] is the group's title, where it has one. */
data class Invite(val id: String, val createdAt: String, val expiresAt: String, val uses: Int, val maxUses: Int?,
    val status: String, val members: List<String>, val group: String?)

data class Member(val gomId: String, val displayName: String, val owner: Boolean, val disabled: Boolean, val deleted: Boolean)

/** A link just made: its path on this server. It is shown once and kept nowhere. */
data class Issued(val path: String)

data class PackSticker(val id: String, val code: String)

data class OwnerPack(val id: String, val name: String, val standard: Boolean, val maker: String?, val makerGomId: String?, val count: Int,
    val stickers: List<PackSticker>)

data class ReportLine(val sender: String, val at: String, val body: String, val sticker: Boolean, val pictures: Int, val videos: Int,
    val files: Int, val reported: Boolean, val encrypted: Boolean)

data class Reported(val gomId: String, val displayName: String, val owner: Boolean, val locked: Boolean)

/** One report: [kind] is message, person or group. */
data class Report(val id: String, val createdAt: String, val kind: String, val note: String?, val group: String?, val reporter: String,
    val about: Reported?, val canRemove: Boolean, val lines: List<ReportLine>)

data class Totals(val count: Int, val bytes: Long)

data class GroupUse(val id: String, val title: String?, val members: Int, val messages: Int, val files: Int, val bytes: Long)

data class PersonUse(val gomId: String, val displayName: String, val deleted: Boolean, val files: Int, val bytes: Long)

/** What Gom keeps. The disk and the folder are missing when uploads are off. */
data class Storage(val diskTotal: Long?, val diskFree: Long?, val database: Long, val folder: Long?, val pictures: Totals,
    val videos: Totals, val files: Totals, val directChats: Int, val directMessages: Int, val directFiles: Int, val directBytes: Long,
    val groups: List<GroupUse>, val people: List<PersonUse>)

/** What a clean-up removes: sent before [before]; [kind] is for files alone, all, image, video or file. */
data class TrimRule(val before: String, val where: String, val announcements: Boolean, val kind: String? = null,
    val minBytes: Long? = null)

/** What a clean-up would remove, or removed; [messages] is for a clean-up of messages. */
data class Trimmed(val pictures: Totals, val videos: Totals, val files: Totals, val conversations: Int, val before: String,
    val messages: Int)

/**
 * What the owner's screens for invites, members, packs, reports and storage ask (the server refuses everyone else, SEC-21).
 * Nothing answered is kept on the phone. Every call blocks: never on the main thread.
 */
class ManageApi(private val http: GomHttp) {
    /** What each of the owner's lists read last, shown while it is read again (UX-21). Held in memory alone. */
    val held = mutableMapOf<String, Any>()

    fun invites(): Read<List<Invite>> = list("/api/invites") { row ->
        row.text("id")?.let { id ->
            Invite(id, row.text("createdAt").orEmpty(), row.text("expiresAt").orEmpty(), row.optInt("uses"),
                if (row.isNull("maxUses")) null else row.optInt("maxUses"), row.text("status") ?: "expired",
                row.rows("members") { "${it.text("displayName").orEmpty()} (@${it.text("gomId").orEmpty()})" },
                row.optJSONObject("group")?.let { it.text("title") ?: "…" })
        }
    }

    fun createInvite(days: Int, uses: Int, group: String?): Read<Issued> =
        issued("/api/invites", JSONObject().put("days", days).put("uses", uses).apply { group?.let { put("group", it) } })

    /** Null when done, otherwise why not; so for every act below that answers a failure. */
    fun revoke(id: String): Failure? = act("DELETE", "/api/invites/${key(id)}")

    fun members(): Read<List<Member>> = list("/api/users") { row ->
        row.text("gomId")?.let {
            Member(it, row.text("displayName") ?: it, row.opt("isOwner") == true, row.opt("disabled") == true, row.opt("deleted") == true)
        }
    }

    fun resetLink(gomId: String, turnOffTwoStep: Boolean): Read<Issued> =
        issued("/api/users/${name(gomId)}/reset-link", JSONObject().put("turnOffTwoStep", turnOffTwoStep))

    fun lock(gomId: String, locked: Boolean): Failure? = act("POST", "/api/users/${name(gomId)}/${if (locked) "disable" else "enable"}")

    fun packs(): Read<List<OwnerPack>> = list("/api/owner/sticker-packs") { row ->
        row.text("id")?.let { id ->
            OwnerPack(id, row.text("name").orEmpty(), row.opt("standard") == true, row.text("maker"), row.text("makerGomId"),
                row.optInt("count"), row.rows("stickers") { PackSticker(it.getString("id"), it.getString("code")) })
        }
    }

    fun setStandard(pack: String, standard: Boolean): Failure? =
        act("PUT", "/api/owner/sticker-packs/${key(pack)}/standard", JSONObject().put("standard", standard))

    fun removePack(pack: String): Failure? = act("DELETE", "/api/owner/sticker-packs/${key(pack)}")

    fun reports(): Read<List<Report>> = read("/api/owner/reports") { answer ->
        answer.rows("reports") { row ->
            val about = row.optJSONObject("about")?.let {
                Reported(it.text("gomId").orEmpty(), it.text("displayName").orEmpty(), it.opt("isOwner") == true, it.opt("locked") == true)
            }
            val reporter = row.getJSONObject("reporter")
            Report(row.getString("id"), row.text("createdAt").orEmpty(), row.text("kind") ?: "message", row.text("note"),
                row.text("group"), "${reporter.text("displayName").orEmpty()} (@${reporter.text("gomId").orEmpty()})", about,
                row.opt("canRemove") == true, row.rows("lines") {
                    ReportLine(it.text("sender").orEmpty(), it.text("at").orEmpty(), it.text("body").orEmpty(), it.opt("sticker") == true,
                        it.optInt("pictures"), it.optInt("videos"), it.optInt("files"), it.opt("reported") == true,
                        it.opt("encrypted") == true)
                })
        }
    }

    fun closeReport(id: String): Failure? = act("DELETE", "/api/owner/reports/${key(id)}")

    fun removeReported(id: String): Failure? = act("DELETE", "/api/owner/reports/${key(id)}/message")

    fun storage(): Read<Storage> = read("/api/owner/storage") { answer ->
        val disk = answer.optJSONObject("disk")
        val direct = answer.getJSONObject("direct")
        Storage(disk?.getLong("total"), disk?.getLong("free"), answer.getLong("database"),
            if (answer.isNull("uploadsFolder")) null else answer.getLong("uploadsFolder"), totals(answer, "pictures"),
            totals(answer, "videos"), totals(answer, "files"), direct.optInt("conversations"), direct.optInt("messages"),
            direct.optInt("files"), direct.optLong("bytes"),
            answer.rows("groups") {
                GroupUse(it.getString("id"), it.text("title"), it.optInt("members"), it.optInt("messages"), it.optInt("files"),
                    it.optLong("bytes"))
            },
            answer.rows("people") {
                PersonUse(it.text("gomId").orEmpty(), it.text("displayName").orEmpty(), it.opt("deleted") == true, it.optInt("files"),
                    it.optLong("bytes"))
            })
    }

    fun deleteEmptyGroup(id: String): Failure? = act("DELETE", "/api/owner/groups/${key(id)}")

    /** What [rule] would remove, of messages or else of files and pictures alone. */
    fun preview(rule: TrimRule, messages: Boolean): Read<Trimmed> = trimmed("${trim(messages)}/preview", json(rule), slow = false)

    /** Removes it, for good; [word] is what the person typed to mean it. Deleting a great many takes a while. */
    fun trim(rule: TrimRule, messages: Boolean, word: String): Read<Trimmed> =
        trimmed(trim(messages), json(rule).put("confirm", word), slow = true)

    private fun trim(messages: Boolean) = "/api/owner/trim/${if (messages) "messages" else "files"}"

    private fun json(rule: TrimRule): JSONObject = JSONObject().put("before", rule.before).put("where", rule.where)
        .put("announcements", rule.announcements).apply {
            rule.kind?.let {
                put("kind", it)
                put("minBytes", rule.minBytes ?: JSONObject.NULL)
            }
        }

    private fun trimmed(path: String, body: JSONObject, slow: Boolean): Read<Trimmed> =
        parse(http.send("POST", path, body.toString(), slow = slow)) { said ->
            val answer = JSONObject(said)
            Trimmed(totals(answer, "pictures"), totals(answer, "videos"), totals(answer, "files"), answer.optInt("conversations"),
                answer.text("before").orEmpty(), answer.optInt("messages"))
        }

    private fun totals(answer: JSONObject, name: String) =
        answer.getJSONObject(name).let { Totals(it.getInt("count"), it.getLong("bytes")) }

    private fun issued(path: String, body: JSONObject): Read<Issued> =
        parse(http.send("POST", path, body.toString())) { Issued(JSONObject(it).getString("path")) }

    /** An id is a name, never a path. */
    private fun key(id: String) = id.filter { it.isLetterOrDigit() || it == '-' }

    private fun name(gomId: String) = gomId.filter { it.isLetterOrDigit() || it == '_' }

    private fun act(method: String, path: String, body: JSONObject? = null): Failure? {
        val answer = http.send(method, path, body?.toString())
        return if (answer.ok) null else Failure.of(answer)
    }

    private fun <T : Any> list(path: String, row: (JSONObject) -> T?): Read<List<T>> =
        parse(http.get(path)) { said -> JSONArray(said).items().filterIsInstance<JSONObject>().mapNotNull(row) }

    private fun <T> read(path: String, take: (JSONObject) -> T): Read<T> = parse(http.get(path)) { take(JSONObject(it)) }

    private fun <T> parse(answer: io.github.quaint666.gom.core.Answer, take: (String) -> T): Read<T> {
        if (!answer.ok) return Read.Refused(Failure.of(answer))
        return try {
            Read.Got(take(answer.body))
        } catch (_: JSONException) {
            Read.Refused(Failure("unknown"))
        }
    }

    private fun <T : Any> JSONObject.rows(name: String, row: (JSONObject) -> T?): List<T> =
        getJSONArray(name).items().filterIsInstance<JSONObject>().mapNotNull(row)
}
