package io.github.quaint666.gom.core

import io.github.quaint666.gom.shared.Lists
import org.json.JSONObject

private val AS_WRITTEN = Regex(Lists.RECOVERY_KEY_AS_WRITTEN)
private val PASSWORD_FIELDS = listOf("password", "current", "newPassword")

/**
 * Whether [body] would send a recovery key where a password belongs, as a password manager may fill it in: such a request is not
 * sent, from any form (E2E-18).
 */
internal fun carriesRecoveryKey(body: JSONObject?): Boolean =
    body != null && PASSWORD_FIELDS.any { field -> (body.opt(field) as? String)?.let { AS_WRITTEN.matches(it.trim()) } == true }
