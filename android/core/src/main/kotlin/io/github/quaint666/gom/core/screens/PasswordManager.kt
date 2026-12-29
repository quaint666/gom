package io.github.quaint666.gom.core.screens

import android.app.Activity
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.credentials.CreatePasswordRequest
import androidx.credentials.CredentialManager
import androidx.credentials.GetCredentialRequest
import androidx.credentials.GetPasswordOption
import androidx.credentials.PasswordCredential
import androidx.credentials.exceptions.CreateCredentialException
import androidx.credentials.exceptions.CreateCredentialNoCreateOptionException
import androidx.credentials.exceptions.CreateCredentialProviderConfigurationException
import androidx.credentials.exceptions.CreateCredentialUnsupportedException
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.credentials.exceptions.GetCredentialException
import androidx.credentials.exceptions.GetCredentialProviderConfigurationException
import androidx.credentials.exceptions.GetCredentialUnsupportedException
import androidx.credentials.exceptions.NoCredentialException
import io.github.quaint666.gom.shared.Words
import java.text.DateFormat
import java.util.Date
import java.util.Locale

/** Whether the recovery key was saved: [No] covers cancelling, [NoManager] a phone with nothing to save it in. */
internal enum class Saved { Yes, No, NoManager }

/** What asking for a saved recovery key gave. No `toString`, so the key cannot reach a log by way of it. */
internal sealed interface TakenKey {
    class Key(val key: String) : TakenKey
    data object Cancelled : TakenKey
    data object None : TakenKey
    data object NoManager : TakenKey
}

/** Android's password manager, for the recovery key only (E2E-3). Nothing here is sent to Gom, and nothing is logged. */
internal interface PasswordManager {
    suspend fun save(activity: Activity, name: String, key: String): Saved
    suspend fun take(activity: Activity): TakenKey
}

/** Credential Manager: the phone's own from Android 14, Google Play services' below it. Each call opens the system's own sheet. */
internal object PhonePasswords : PasswordManager {
    override suspend fun save(activity: Activity, name: String, key: String): Saved = try {
        CredentialManager.create(activity).createCredential(activity, CreatePasswordRequest(name, key))
        Saved.Yes
    } catch (_: CreateCredentialNoCreateOptionException) {
        Saved.NoManager
    } catch (_: CreateCredentialProviderConfigurationException) {
        Saved.NoManager
    } catch (_: CreateCredentialUnsupportedException) {
        Saved.NoManager
    } catch (_: CreateCredentialException) {
        Saved.No
    }

    override suspend fun take(activity: Activity): TakenKey = try {
        val request = GetCredentialRequest(listOf(GetPasswordOption()))
        val found = CredentialManager.create(activity).getCredential(activity, request).credential
        if (found is PasswordCredential) TakenKey.Key(found.password) else TakenKey.None
    } catch (_: GetCredentialCancellationException) {
        TakenKey.Cancelled
    } catch (_: GetCredentialProviderConfigurationException) {
        TakenKey.NoManager
    } catch (_: GetCredentialUnsupportedException) {
        TakenKey.NoManager
    } catch (_: NoCredentialException) {
        TakenKey.None
    } catch (_: GetCredentialException) {
        // Whatever else ends without a key.
        TakenKey.None
    }
}

internal val LocalPasswords = staticCompositionLocalOf<PasswordManager> { PhonePasswords }

/**
 * The name a recovery key is saved under, the web's: the Gom ID, and when the key was made, so that it is added beside an older one
 * and never over it. Filled into a sign-in form by mistake, the key is held back there (E2E-18).
 */
internal fun Words.keyName(gomId: String, made: Long): String = keys.managerName(gomId,
    DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.MEDIUM, Locale.forLanguageTag(locale)).format(Date(made)))
