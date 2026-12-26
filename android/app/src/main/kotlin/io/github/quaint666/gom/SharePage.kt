package io.github.quaint666.gom

import org.json.JSONArray
import org.json.JSONObject

/** The share waiting for a conversation, as the page is told of it; null when there is none. */
fun Shares.pending(): String? = held()?.let { ToPage.share(it.text, it.files) }

/** The share as the page reads it (`Scripts/app.ts`, `shareOf`). */
internal fun ToPage.share(text: String, files: List<SharedFile>): String = JSONObject()
    .put("t", "share").put("text", text)
    .put("files", JSONArray().apply { files.forEach { put(JSONObject().put("url", "${Origins.SHARE_PATH}${it.token}").put("name", it.name).put("type", it.type)) } })
    .toString()
