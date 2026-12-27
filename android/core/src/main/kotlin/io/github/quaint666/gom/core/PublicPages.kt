package io.github.quaint666.gom.core

import java.net.URI

/** The pages anyone may read that the app shows as screens of its own (ACC-39, PLT-56). */
val PUBLIC_PAGES = listOf("privacy", "terms", "help", "whats-new", "delete-account")

/** The address of the public page [name] on [origin], in [language] (PLT-40). */
fun publicPage(origin: String, name: String, language: String): String = "$origin/$name?lang=$language"

/** Whether [address] is the start of [origin], where a public page's own way back leads: the app's screens stand in for it. */
fun isGomStart(origin: String, address: String): Boolean {
    val at = runCatching { URI(address) }.getOrNull() ?: return false
    val gom = URI(origin)
    return at.scheme == gom.scheme && at.rawAuthority == gom.rawAuthority && at.rawPath.orEmpty() in setOf("", "/")
}

/** Whether [address] is one of those pages of [origin], so that the web view may go there itself. */
fun isPublicPage(origin: String, address: String): Boolean {
    val at = runCatching { URI(address) }.getOrNull() ?: return false
    val gom = URI(origin)
    return at.scheme == gom.scheme && at.rawAuthority == gom.rawAuthority && at.rawPath.orEmpty().removePrefix("/") in PUBLIC_PAGES
}
