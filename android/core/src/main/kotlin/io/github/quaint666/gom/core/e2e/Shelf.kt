package io.github.quaint666.gom.core.e2e

import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/** Where opened words stand on the phone: beside the saved message they belong to, so that they go when it goes. */
interface WordStore {
    /** What is kept for the message of [chat] whose envelope carries [signature]. */
    fun words(chat: String, signature: String): ByteArray?

    /** Kept only where that message is held. */
    fun keepWords(chat: String, signature: String, words: ByteArray)

    fun forgetWords()
}

/** The data key's name among the keys: wiped with them, and then nothing kept here can be read. */
private const val WORDS_KEY = "words-key"
private const val KEY_BYTES = 32

/**
 * Opened words kept so that a message is opened only once (MSG-66): sealed under a key that is itself sealed under Android
 * Keystore, and bound to the one envelope they came from.
 */
internal class Shelf(private val keys: PhoneKeys, private val store: WordStore) {

    /** Null where none is kept, or what is kept does not open for this envelope: the message is then opened as if new. */
    fun load(chat: String, sender: String, clientId: String, sealed: Envelope64): Opened? {
        val kept = store.words(chat, sealed.signature) ?: return null
        val key = keys.note(WORDS_KEY)?.let(::unbase64) ?: return null
        val clear = openWithNonce(key, bound(chat, sender, clientId, sealed), kept) ?: return null
        return try {
            read(JSONObject(clear.decodeToString()))
        } catch (_: JSONException) {
            null
        }
    }

    fun save(chat: String, sender: String, clientId: String, sealed: Envelope64, opened: Opened) {
        val clear = written(opened).toString().encodeToByteArray()
        store.keepWords(chat, sealed.signature, sealWithNonce(key(), bound(chat, sender, clientId, sealed), clear, secureRandom))
    }

    @Synchronized
    private fun key(): ByteArray = keys.note(WORDS_KEY)?.let(::unbase64)
        ?: secureRandom(KEY_BYTES).also { keys.saveNote(WORDS_KEY, base64(it)) }

    private fun bound(chat: String, sender: String, clientId: String, sealed: Envelope64) = framed("gom/kept-words/v1", chat, sender,
        clientId, sealed.keyNumber.toString(), sealed.revision.toString(), sealed.replyTo.orEmpty(), sealed.ciphertext)

    private fun written(opened: Opened) = JSONObject().put("u", opened.unchecked).also { json ->
        when (val content = opened.content) {
            is Content.Words -> json.put("t", content.text).put("b", content.box)
            is Content.Sticker -> json.put("s", content.sticker)
        }
        opened.files?.let { files -> json.put("f", JSONArray(files.map(::fileText))) }
    }

    private fun read(json: JSONObject): Opened {
        val content = if (json.has("s")) Content.Sticker(json.getString("s"))
        else Content.Words(json.getString("t"), if (json.has("b")) json.getString("b") else null)
        val files = json.optJSONArray("f")?.let { all -> (0 until all.length()).mapNotNull { fileOf(all.getString(it)) } }
        return Opened(content, json.getBoolean("u"), files)
    }
}
