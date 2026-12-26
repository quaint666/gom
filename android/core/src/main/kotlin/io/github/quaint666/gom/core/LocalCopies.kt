package io.github.quaint666.gom.core

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import androidx.core.database.sqlite.transaction
import java.time.Instant
import java.time.format.DateTimeParseException
import org.json.JSONObject

/** What the app keeps of the chats it has read. It is one person's at a time. */
interface Copies {
    /** The person signed in: another one's copies are removed. */
    fun belongTo(user: String)

    fun wipe()
}

/**
 * The messages kept on the phone, as the server holds them (an encrypted one stays encrypted: there is no way to put its words
 * here), in a database no backup reaches. A message taken back, removed or run out leaves it with its words, also where another
 * message quotes it, and what is deleted is overwritten in the file. [now] is the time that ends a disappearing message.
 * Blocks: never on the main thread.
 */
class LocalCopies(context: Context, name: String = "chats.db", private val now: () -> Long = System::currentTimeMillis) :
    SQLiteOpenHelper(context, context.noBackupFilesDir.resolve(name).path, null, 1), Copies {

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
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) = Unit

    override fun belongTo(user: String) = write { db ->
        val owner = db.rawQuery("SELECT id FROM owner", null).use { if (it.moveToFirst()) it.getString(0) else null }
        if (owner == user) return@write
        empty(db)
        db.execSQL("INSERT INTO owner (id) VALUES (?)", arrayOf(user))
    }

    override fun wipe() = write(::empty)

    private fun empty(db: SQLiteDatabase) {
        for (table in listOf("owner", "messages", "cursors")) db.delete(table, null, null)
    }

    /**
     * Takes [chat]'s events (`{seq, kind, message}`), as the socket or a catch-up gives them. A kind the app does not know still
     * counts, so that its number is never taken for a gap (PLT-41).
     */
    fun apply(chat: String, events: List<JSONObject>) = write { db ->
        for (event in events) {
            val number = event.number("seq") ?: continue
            keepCursor(db, chat, number)
            val message = event.optJSONObject("message") ?: continue
            val id = message.text("id") ?: continue
            val seq = message.number("seq") ?: continue
            val held = db.rawQuery("SELECT event FROM messages WHERE chat = ? AND id = ?", arrayOf(chat, id))
                .use { if (it.moveToFirst()) it.getLong(0) else null }
            if (held != null && held > number) continue
            val gone = event.text("kind") == "deleted" || message.opt("deleted") == true || message.opt("removed") == true
            val kept = if (gone) tombstone(message) else message
            db.insertWithOnConflict("messages", null, ContentValues().apply {
                put("chat", chat)
                put("id", id)
                put("seq", seq)
                put("event", number)
                put("expires", message.text("expiresAt")?.let(::millis))
                put("json", kept.toString())
            }, SQLiteDatabase.CONFLICT_REPLACE)
            if (gone) unquote(db, chat, setOf(id))
        }
    }

    /** [chat]'s messages, oldest first. */
    fun messages(chat: String): List<JSONObject> {
        endExpired()
        return readableDatabase.rawQuery("SELECT json FROM messages WHERE chat = ? ORDER BY seq", arrayOf(chat)).use { rows ->
            buildList { while (rows.moveToNext()) add(JSONObject(rows.getString(0))) }
        }
    }

    /** The number of the last event taken of [chat]: a catch-up asks for what comes after it. */
    fun cursor(chat: String): Long = readableDatabase.rawQuery("SELECT seq FROM cursors WHERE chat = ?", arrayOf(chat))
        .use { if (it.moveToFirst()) it.getLong(0) else 0 }

    /** A chat the person is no longer in. */
    fun forget(chat: String) = write { db ->
        db.delete("messages", "chat = ?", arrayOf(chat))
        db.delete("cursors", "chat = ?", arrayOf(chat))
    }

    /** Removes what has run out; done on every read, and by whoever keeps time while a chat is shown. */
    fun endExpired() = write { db ->
        val run = db.rawQuery("SELECT chat, id FROM messages WHERE expires IS NOT NULL AND expires <= ?", arrayOf(now().toString())).use { rows ->
            buildList { while (rows.moveToNext()) add(rows.getString(0) to rows.getString(1)) }
        }
        for ((chat, ids) in run.groupBy({ it.first }, { it.second })) {
            for (id in ids) db.delete("messages", "chat = ? AND id = ?", arrayOf(chat, id))
            unquote(db, chat, ids.toSet())
        }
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

        fun millis(time: String): Long? = try {
            Instant.parse(time).toEpochMilli()
        } catch (_: DateTimeParseException) {
            try { java.time.OffsetDateTime.parse(time).toInstant().toEpochMilli() } catch (_: DateTimeParseException) { null }
        }
    }
}
