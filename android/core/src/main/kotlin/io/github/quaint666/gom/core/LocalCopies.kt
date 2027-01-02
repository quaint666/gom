package io.github.quaint666.gom.core

import io.github.quaint666.gom.core.e2e.WordStore
import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import androidx.core.database.sqlite.transaction
import java.util.Base64
import org.json.JSONObject

/** What the app keeps of the chats it has read. It is one person's at a time. */
interface Copies {
    /** The person signed in: another one's copies are removed. */
    fun belongTo(user: String)

    fun wipe()

    /** Keeps who is signed in, as `GET /api/me` answered, so that the app can show them their chats before it can ask (MSG-62). */
    fun keepMe(body: String) {}

    /** The last [keepMe] of the person these copies belong to. */
    fun keptMe(): String? = null

    /** Keeps an answer of the server's, so that a screen opens with what was last heard (UX-21). */
    fun keepAnswer(path: String, body: String) {}

    fun keptAnswer(path: String): String? = null
}

/** The copies the chat list reads and keeps. */
interface ChatStore : Copies {
    /** Keeps [user]'s chat list; nothing is kept once the copies are no longer theirs. */
    fun keepList(user: String, json: String)

    /** [user]'s chat list as last kept. */
    fun keptList(user: String): String?

    /** The conversation each saved attachment is in and the message that carries it, as kept, by the attachment's id. */
    fun fileMessages(): Map<String, Pair<String, String>> = emptyMap()

    /** For each chat the phone holds messages of, the number of the last event taken. */
    fun cursors(): Map<String, Long>

    /** Takes a chat's numbered events. */
    fun apply(chat: String, events: List<JSONObject>)

    /** The owner trimmed [chat]: its kept messages go, to be asked for again (MSG-65). What waits to be sent stays. */
    fun trimmed(chat: String)

    /** A message the person deleted for themself. */
    fun remove(chat: String, message: String)

    /** A chat the person is no longer in, or deleted for themself. */
    fun forget(chat: String)
}

/** The messages written and not yet taken by the server (MSG-9). */
interface OutboxStore {
    /** What is waiting, in the order written: the conversation and what was kept of the message. */
    fun outbox(): List<Pair<String, JSONObject>>

    fun hold(chat: String, clientId: String, item: JSONObject)

    /** Writes how a waiting one now stands; one that has gone is not brought back. */
    fun note(clientId: String, item: JSONObject)

    fun drop(clientId: String)
}

/** Everything the phone keeps of the chats. */
interface PhoneStore : ThreadStore, OutboxStore

/** The copies an open conversation reads and keeps. */
interface ThreadStore : ChatStore {
    /** The number of the last event taken of [chat]: a catch-up asks for what comes after it. */
    fun cursor(chat: String): Long

    /** Starts taking [chat]'s events, after number [at] where none has been taken yet. */
    fun begin(chat: String, at: Long)

    /**
     * Takes a page of [chat]'s history, as true as event [asOf]: the messages before [before] (the newest, when null), with
     * [hasMore] still older than them. What is held in the page's reach and is not in it has been taken away.
     */
    fun page(chat: String, messages: List<JSONObject>, asOf: Long, before: Long?, hasMore: Boolean)

    /** A message of yours as the server answered its sending. It does not move the chat's number: the stream does that. */
    fun sent(chat: String, message: JSONObject)

    /** [chat]'s messages from number [from] on, oldest first. */
    fun messages(chat: String, from: Long = 0): List<JSONObject>

    /** The number of the oldest of the [count] newest messages held before [below]; null when none is held there. */
    fun startOf(chat: String, count: Int, below: Long): Long?
}

/**
 * The messages kept on the phone, as the server holds them (an encrypted one stays encrypted: there is no way to put its words
 * here), in a database no backup reaches. A message taken back, removed or run out leaves it with its words, also where another
 * message quotes it, and what is deleted is overwritten in the file. [now] is the time that ends a disappearing message.
 * Blocks: never on the main thread.
 */
class LocalCopies(context: Context, name: String = "chats.db",
    /** Seals what waits to be sent: the words of an encrypted chat are not written to the disk as they are (MSG-66). */
    private val seal: Seal? = null, private val now: () -> Long = System::currentTimeMillis) :
    SQLiteOpenHelper(context, context.noBackupFilesDir.resolve(name).path, null, 5), PhoneStore, WordStore {

    override fun onConfigure(db: SQLiteDatabase) {
        // No second file that keeps old pages.
        db.disableWriteAheadLogging()
        db.rawQuery("PRAGMA secure_delete = ON", null).use { it.moveToFirst() }
    }

    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL("CREATE TABLE owner (id TEXT NOT NULL)")
        // `event`: the number of the chat's event that last wrote the row, so that an older one cannot bring words back.
        db.execSQL("CREATE TABLE messages (chat TEXT NOT NULL, id TEXT NOT NULL, seq INTEGER NOT NULL, event INTEGER NOT NULL, " +
            "expires INTEGER, json TEXT NOT NULL, PRIMARY KEY (chat, id))")
        db.execSQL("CREATE TABLE cursors (chat TEXT PRIMARY KEY, seq INTEGER NOT NULL)")
        createHome(db)
        createOutbox(db)
        createWords(db)
        createReactions(db)
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
        if (oldVersion < 2) createHome(db)
        if (oldVersion < 3) createOutbox(db)
        if (oldVersion < 4) createWords(db)
        if (oldVersion < 5) createReactions(db)
    }

    /** `felt`: the opened reactions to a message, sealed as its words are (MSG-66). */
    private fun createReactions(db: SQLiteDatabase) = db.execSQL("ALTER TABLE messages ADD COLUMN felt BLOB")

    override fun reactions(chat: String, message: String): ByteArray? =
        readableDatabase.rawQuery("SELECT felt FROM messages WHERE chat = ? AND id = ?", arrayOf(chat, message))
            .use { if (it.moveToFirst() && !it.isNull(0)) it.getBlob(0) else null }

    override fun keepReactions(chat: String, message: String, reactions: ByteArray) = write { db ->
        db.update("messages", ContentValues().apply { put("felt", reactions) }, "chat = ? AND id = ?", arrayOf(chat, message))
    }

    /** `tag`: the signature of a sealed message's envelope; `words`: what it says, once opened, sealed (MSG-66). */
    private fun createWords(db: SQLiteDatabase) {
        db.execSQL("ALTER TABLE messages ADD COLUMN tag TEXT")
        db.execSQL("ALTER TABLE messages ADD COLUMN words BLOB")
        db.execSQL("CREATE INDEX messages_tag ON messages (chat, tag)")
    }

    override fun words(chat: String, signature: String): ByteArray? =
        readableDatabase.rawQuery("SELECT words FROM messages WHERE chat = ? AND tag = ?", arrayOf(chat, signature))
            .use { if (it.moveToFirst() && !it.isNull(0)) it.getBlob(0) else null }

    override fun keepWords(chat: String, signature: String, words: ByteArray) = write { db ->
        db.update("messages", ContentValues().apply { put("words", words) }, "chat = ? AND tag = ?", arrayOf(chat, signature))
    }

    override fun forgetWords() = write { db ->
        db.execSQL("UPDATE messages SET words = NULL, felt = NULL")
    }

    private fun createOutbox(db: SQLiteDatabase) = db.execSQL("CREATE TABLE outbox (client TEXT PRIMARY KEY, chat TEXT NOT NULL, json TEXT NOT NULL)")

    /** What the first screen shows: who is signed in, and their list of chats. */
    private fun createHome(db: SQLiteDatabase) = db.execSQL("CREATE TABLE home (name TEXT PRIMARY KEY, json TEXT NOT NULL)")

    override fun belongTo(user: String) = write { db ->
        if (owner(db) == user) return@write
        empty(db)
        db.execSQL("INSERT INTO owner (id) VALUES (?)", arrayOf(user))
    }

    override fun wipe() = write(::empty)

    /** Told after saved messages have gone or changed, with the attachments the saved ones still carry (MED-45). */
    var left: (Set<String>) -> Unit = {}

    /** Whether a saved message carries [attachment]. */
    fun carries(attachment: String): Boolean = attachment in carried(
        readableDatabase.rawQuery("SELECT json FROM messages WHERE json LIKE ?", arrayOf("%$attachment%")))

    /** The conversation each attachment of a saved message is in. */
    override fun fileMessages(): Map<String, Pair<String, String>> =
        readableDatabase.rawQuery("SELECT chat, json FROM messages", null).use { rows ->
            buildMap {
                while (rows.moveToNext()) {
                    val kept = rows.getString(0) to rows.getString(1)
                    for (id in carriedBy(JSONObject(kept.second))) put(id, kept)
                }
            }
        }

    private fun carried(rows: android.database.Cursor): Set<String> = rows.use {
        buildSet { while (rows.moveToNext()) addAll(carriedBy(JSONObject(rows.getString(0)))) }
    }

    private fun carriedBy(message: JSONObject): List<String> {
        val all = message.optJSONArray("attachments") ?: return emptyList()
        return (0 until all.length()).mapNotNull { all.optJSONObject(it) }.filter { it.opt("removed") != true }.mapNotNull { it.text("id") }
    }

    /** Set when a saved message has gone, or has lost a file it carried: only then is it worth asking what is left. */
    @Volatile
    private var lost = false

    private fun tellWhatIsLeft() {
        if (!lost) return
        lost = false
        left(carried(readableDatabase.rawQuery("SELECT json FROM messages", null)))
    }

    override fun keepMe(body: String) = write { db -> if (owner(db) != null) keepHome(db, "me", body) }

    override fun keptMe(): String? = home("me")

    override fun keepList(user: String, json: String) = write { db -> if (owner(db) == user) keepHome(db, "list", json) }

    override fun keptList(user: String): String? = if (owner(readableDatabase) == user) home("list") else null

    override fun keepAnswer(path: String, body: String) = write { db -> if (owner(db) != null) keepHome(db, "answer:$path", body) }

    override fun keptAnswer(path: String): String? = home("answer:$path")

    private fun owner(db: SQLiteDatabase): String? = db.rawQuery("SELECT id FROM owner", null).use { if (it.moveToFirst()) it.getString(0) else null }

    private fun keepHome(db: SQLiteDatabase, name: String, json: String) =
        db.execSQL("INSERT OR REPLACE INTO home (name, json) VALUES (?, ?)", arrayOf(name, json))

    private fun home(name: String): String? = readableDatabase.rawQuery("SELECT json FROM home WHERE name = ?", arrayOf(name))
        .use { if (it.moveToFirst()) it.getString(0) else null }

    private fun empty(db: SQLiteDatabase) {
        for (table in listOf("owner", "messages", "cursors", "home", "outbox")) db.delete(table, null, null)
    }

    /**
     * Takes [chat]'s events (`{seq, kind, message}`), as the socket or a catch-up gives them. A kind the app does not know still
     * counts, so that its number is never taken for a gap (PLT-41).
     */
    override fun apply(chat: String, events: List<JSONObject>) {
        applied(chat, events)
        tellWhatIsLeft()
    }

    private fun applied(chat: String, events: List<JSONObject>) = write { db ->
        for (event in events) {
            val number = event.number("seq") ?: continue
            keepCursor(db, chat, number)
            val message = event.optJSONObject("message") ?: continue
            // A change to a message from before the oldest one held is not kept alone: it would leave a hole behind it.
            val alone = event.text("kind") != "created" && held(db, chat, message.text("id")) == null &&
                oldest(db, chat)?.let { (message.number("seq") ?: 0) < it } == true
            if (!alone) keep(db, chat, message, number, event.text("kind") == "deleted")
        }
    }

    override fun begin(chat: String, at: Long) = write { db ->
        db.execSQL("INSERT OR IGNORE INTO cursors (chat, seq) VALUES (?, ?)", arrayOf<Any>(chat, at))
    }

    override fun page(chat: String, messages: List<JSONObject>, asOf: Long, before: Long?, hasMore: Boolean) {
        write { db ->
            val ids = messages.mapNotNull { it.text("id") }.toSet()
            val lowest = messages.mapNotNull { it.number("seq") }.minOrNull() ?: 0
            val from = if (hasMore) lowest else 0
            val held = db.rawQuery("SELECT id, seq, event FROM messages WHERE chat = ?", arrayOf(chat)).use { rows ->
                buildList { while (rows.moveToNext()) add(Triple(rows.getString(0), rows.getLong(1), rows.getLong(2))) }
            }
            // The newest page that shares nothing with what is held leaves a hole under it: what is older is asked for again.
            val apart = before == null && hasMore && held.none { it.first in ids }
            val gone = held.filter { (id, seq, event) ->
                id !in ids && event <= asOf && ((seq >= from && (before == null || seq < before)) || (apart && seq < lowest))
            }.map { it.first }.toSet()
            if (gone.isNotEmpty()) lost = true
            for (id in gone) db.delete("messages", "chat = ? AND id = ?", arrayOf(chat, id))
            unquote(db, chat, gone)
            for (message in messages) keep(db, chat, message, asOf, deleted = false)
        }
        tellWhatIsLeft()
    }

    /** Keeps [message] as it was at event [number], unless a later one already wrote it. */
    private fun keep(db: SQLiteDatabase, chat: String, message: JSONObject, number: Long, deleted: Boolean) {
        val id = message.text("id") ?: return
        val seq = message.number("seq") ?: return
        if ((held(db, chat, id) ?: 0) > number) return
        val gone = deleted || message.opt("deleted") == true || message.opt("removed") == true
        val before = db.rawQuery("SELECT json FROM messages WHERE chat = ? AND id = ?", arrayOf(chat, id)).use { rows ->
            if (rows.moveToFirst()) carriedBy(JSONObject(rows.getString(0))) else emptyList()
        }
        if (before.isNotEmpty() && (gone || !carriedBy(message).containsAll(before))) lost = true
        val tag = if (gone) null else message.optJSONObject("sealed")?.text("signature")
        // The same envelope fetched again keeps what was opened from it; a changed or deleted message takes it away.
        val opened = tag?.let { words(chat, it) }
        // Reactions belong to the message whatever its words become; they go with it.
        val felt = if (gone) null else reactions(chat, id)
        db.insertWithOnConflict("messages", null, ContentValues().apply {
            put("tag", tag)
            put("words", opened)
            put("felt", felt)
            put("chat", chat)
            put("id", id)
            put("seq", seq)
            put("event", number)
            put("expires", message.text("expiresAt")?.let(::millis))
            put("json", (if (gone) tombstone(message) else message).toString())
        }, SQLiteDatabase.CONFLICT_REPLACE)
        if (gone) unquote(db, chat, setOf(id))
    }

    /** The number of the event that last wrote the row, or null when the message is not held. */
    private fun held(db: SQLiteDatabase, chat: String, id: String?): Long? = id?.let {
        db.rawQuery("SELECT event FROM messages WHERE chat = ? AND id = ?", arrayOf(chat, it)).use { rows -> if (rows.moveToFirst()) rows.getLong(0) else null }
    }

    private fun oldest(db: SQLiteDatabase, chat: String): Long? = db.rawQuery("SELECT min(seq) FROM messages WHERE chat = ?", arrayOf(chat))
        .use { if (it.moveToFirst() && !it.isNull(0)) it.getLong(0) else null }

    override fun messages(chat: String, from: Long): List<JSONObject> {
        endExpired()
        return readableDatabase.rawQuery("SELECT json FROM messages WHERE chat = ? AND seq >= ? ORDER BY seq", arrayOf(chat, from.toString())).use { rows ->
            buildList { while (rows.moveToNext()) add(JSONObject(rows.getString(0))) }
        }
    }

    override fun startOf(chat: String, count: Int, below: Long): Long? = readableDatabase.rawQuery(
        "SELECT min(seq) FROM (SELECT seq FROM messages WHERE chat = ? AND seq < ? ORDER BY seq DESC LIMIT ?)",
        arrayOf(chat, below.toString(), count.toString()),
    ).use { if (it.moveToFirst() && !it.isNull(0)) it.getLong(0) else null }

    override fun cursor(chat: String): Long = readableDatabase.rawQuery("SELECT seq FROM cursors WHERE chat = ?", arrayOf(chat))
        .use { if (it.moveToFirst()) it.getLong(0) else 0 }

    override fun cursors(): Map<String, Long> = readableDatabase.rawQuery("SELECT chat, seq FROM cursors", null).use { rows ->
        buildMap { while (rows.moveToNext()) put(rows.getString(0), rows.getLong(1)) }
    }

    override fun remove(chat: String, message: String) {
        lost = true
        write { db ->
            db.delete("messages", "chat = ? AND id = ?", arrayOf(chat, message))
            unquote(db, chat, setOf(message))
        }
        tellWhatIsLeft()
    }

    override fun trimmed(chat: String) {
        lost = true
        write { db -> db.delete("messages", "chat = ?", arrayOf(chat)) }
        tellWhatIsLeft()
    }

    override fun forget(chat: String) {
        lost = true
        write { db ->
            db.delete("messages", "chat = ?", arrayOf(chat))
            db.delete("cursors", "chat = ?", arrayOf(chat))
            db.delete("outbox", "chat = ?", arrayOf(chat))
        }
        tellWhatIsLeft()
    }

    override fun sent(chat: String, message: JSONObject) {
        write { db -> keep(db, chat, message, message.number("seq") ?: 0, deleted = false) }
        tellWhatIsLeft()
    }

    override fun outbox(): List<Pair<String, JSONObject>> = readableDatabase.rawQuery("SELECT chat, json FROM outbox ORDER BY rowid", null)
        .use { rows -> buildList { while (rows.moveToNext()) revealed(rows.getString(1))?.let { add(rows.getString(0) to it) } } }

    override fun hold(chat: String, clientId: String, item: JSONObject) = write { db ->
        db.execSQL("INSERT OR IGNORE INTO outbox (client, chat, json) VALUES (?, ?, ?)", arrayOf(clientId, chat, hidden(item)))
    }

    override fun note(clientId: String, item: JSONObject) = write { db ->
        db.execSQL("UPDATE outbox SET json = ? WHERE client = ?", arrayOf(hidden(item), clientId))
    }

    override fun drop(clientId: String) = write { db ->
        db.delete("outbox", "client = ?", arrayOf(clientId))
    }

    private fun hidden(item: JSONObject): String =
        seal?.let { Base64.getEncoder().encodeToString(it.seal(item.toString().encodeToByteArray())) } ?: item.toString()

    /** A row from before rows were sealed is read as it is; null for one that cannot be read. */
    private fun revealed(kept: String): JSONObject? {
        if (kept.startsWith("{")) return JSONObject(kept)
        val clear = try {
            seal?.open(Base64.getDecoder().decode(kept))
        } catch (_: IllegalArgumentException) {
            null
        }
        return clear?.let { JSONObject(it.decodeToString()) }
    }

    /** Removes what has run out; done on every read, and by whoever keeps time while a chat is shown. */
    fun endExpired() {
        if (!ended()) return
        lost = true
        tellWhatIsLeft()
    }

    private fun ended(): Boolean {
        var any = false
        write { db -> any = ran(db) }
        return any
    }

    private fun ran(db: SQLiteDatabase): Boolean {
        val run = db.rawQuery("SELECT chat, id FROM messages WHERE expires IS NOT NULL AND expires <= ?", arrayOf(now().toString())).use { rows ->
            buildList { while (rows.moveToNext()) add(rows.getString(0) to rows.getString(1)) }
        }
        for ((chat, ids) in run.groupBy({ it.first }, { it.second })) {
            for (id in ids) db.delete("messages", "chat = ? AND id = ?", arrayOf(chat, id))
            unquote(db, chat, ids.toSet())
        }
        return run.isNotEmpty()
    }

    private fun keepCursor(db: SQLiteDatabase, chat: String, number: Long) {
        db.execSQL("INSERT INTO cursors (chat, seq) VALUES (?, ?) ON CONFLICT (chat) DO UPDATE SET seq = max(seq, excluded.seq)",
            arrayOf<Any>(chat, number))
    }

    /** Takes out of [chat]'s other messages what they quote of [gone]. */
    private fun unquote(db: SQLiteDatabase, chat: String, gone: Set<String>) {
        val changed = db.rawQuery("SELECT id, json FROM messages WHERE chat = ?", arrayOf(chat)).use { rows ->
            buildList {
                while (rows.moveToNext()) {
                    val message = JSONObject(rows.getString(1))
                    val reply = message.optJSONObject("reply") ?: continue
                    if (reply.text("id") !in gone) continue
                    message.put("reply", JSONObject().put("id", reply.text("id")))
                    add(rows.getString(0) to message.toString())
                }
            }
        }
        for ((id, json) in changed) db.update("messages", ContentValues().apply { put("json", json) }, "chat = ? AND id = ?", arrayOf(chat, id))
    }

    private fun write(change: (SQLiteDatabase) -> Unit) = writableDatabase.transaction { change(this) }

    private companion object {
        /** What is left of a message that is gone: that it was there, by whom and when, and nothing it said or carried. */
        val LEFT = listOf("id", "seq", "conversationId", "clientId", "sender", "createdAt", "deleted", "removed")

        fun tombstone(message: JSONObject): JSONObject = JSONObject().also { left ->
            for (name in LEFT) if (message.has(name)) left.put(name, message.get(name))
        }
    }
}
