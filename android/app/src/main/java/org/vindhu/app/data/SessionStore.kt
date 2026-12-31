package org.vindhu.app.data

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import org.vindhu.app.chat.ChatPins
import java.security.KeyStore
import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

private val Context.dataStore by preferencesDataStore(name = "vindhu")

/** Matrix session fields, mirrored so we can restore without logging in again. */
@Serializable
data class StoredMatrixSession(
    val accessToken: String,
    val refreshToken: String?,
    val userId: String,
    val deviceId: String,
    val homeserverUrl: String,
)

/**
 * Persists the API token, the Matrix session and the chat-store passphrase.
 * Every value is encrypted with an AES key that lives in the Android Keystore,
 * so the files on disk are useless without this device's secure hardware.
 */
class SessionStore(private val context: Context) {
    private val apiTokenKey = stringPreferencesKey("api_token")
    private val matrixSessionKey = stringPreferencesKey("matrix_session")
    private val storePassKey = stringPreferencesKey("matrix_store_passphrase")

    private val json = Json { ignoreUnknownKeys = true }

    @Volatile private var cachedToken: String? = null

    /** A read still under way must not bring back a token that was just removed. */
    private val tokenLock = Mutex()

    suspend fun apiToken(): String? =
        cachedToken ?: tokenLock.withLock { cachedToken ?: read(apiTokenKey)?.also { cachedToken = it } }

    suspend fun setApiToken(token: String?) = tokenLock.withLock {
        cachedToken = token
        write(apiTokenKey, token)
    }

    suspend fun matrixSession(): StoredMatrixSession? =
        read(matrixSessionKey)?.let { runCatching { json.decodeFromString<StoredMatrixSession>(it) }.getOrNull() }

    suspend fun setMatrixSession(session: StoredMatrixSession?) =
        write(matrixSessionKey, session?.let { json.encodeToString(it) })

    private val claimPendingKey = stringPreferencesKey("matrix_claim_pending")

    /** The API hasn't confirmed yet that this phone finished setting up chat. */
    suspend fun claimPending(): Boolean = read(claimPendingKey) != null

    suspend fun setClaimPending(pending: Boolean) = write(claimPendingKey, if (pending) "yes" else null)

    private val devicePasswordKey = stringPreferencesKey("matrix_device_password")

    /** The Matrix password only this phone knows (it replaced the API's one-time password). */
    suspend fun matrixDevicePassword(): String? = read(devicePasswordKey)

    suspend fun setMatrixDevicePassword(password: String?) = write(devicePasswordKey, password)

    private val recoveryKeyKey = stringPreferencesKey("matrix_recovery_key")
    private val recoveryKeyOwnerKey = stringPreferencesKey("matrix_recovery_key_owner")

    /** The chat backup's recovery key, kept so this phone can show it and re-use it after moving chats. */
    suspend fun recoveryKey(): String? = read(recoveryKeyKey)

    /** The chat account the recovery key belongs to (null for keys saved before this was recorded). */
    suspend fun recoveryKeyOwner(): String? = read(recoveryKeyOwnerKey)

    /** [unsaved]: a new key the user hasn't been able to save anywhere yet (see [recoveryKeyUnsaved]). */
    suspend fun setRecoveryKey(key: String?, owner: String?, unsaved: Boolean = false, useless: Boolean = false) {
        // All in one go: if the app is closed in between, a useless key must never look like a good one, or the other way round.
        val values = mapOf(
            recoveryKeyKey to key,
            recoveryKeyOwnerKey to key?.let { owner },
            recoveryKeyUnsavedKey to if (unsaved && key != null) "yes" else null,
            recoveryKeyUselessKey to if (useless) "yes" else null,
        )
        context.dataStore.edit { prefs ->
            for ((name, value) in values) if (value == null) prefs.remove(name) else prefs[name] = encrypt(value)
        }
    }

    private val recoveryKeyUselessKey = stringPreferencesKey("matrix_recovery_key_useless")

    /**
     * The saved key, if any, opens a backup without the account's security keys, or one that's being replaced: never
     * to be shown. Also set while a new one is being made, until it's saved here.
     */
    suspend fun recoveryKeyUseless(): Boolean = read(recoveryKeyUselessKey) != null

    suspend fun setRecoveryKeyUseless(useless: Boolean = true) = write(recoveryKeyUselessKey, if (useless) "yes" else null)

    private val recoveryKeyUnsavedKey = stringPreferencesKey("matrix_recovery_key_unsaved")

    /** The user still has to be asked to save the key, also after the app was closed in between. */
    suspend fun recoveryKeyUnsaved(): Boolean = read(recoveryKeyUnsavedKey) != null

    suspend fun setRecoveryKeyUnsaved(unsaved: Boolean) = write(recoveryKeyUnsavedKey, if (unsaved) "yes" else null)

    private val chatSeenKey = stringPreferencesKey("chat_seen")

    /** When the newest message seen in each chat was sent, by match id. Only kept here: nobody is told. Null before the first is noted. */
    suspend fun chatSeen(): Map<String, Long>? =
        read(chatSeenKey)?.let { runCatching { json.decodeFromString<Map<String, Long>>(it) }.getOrNull() }

    suspend fun setChatSeen(seen: Map<String, Long>?) = write(chatSeenKey, seen?.let { json.encodeToString(it) })

    private val chatPinsKey = stringPreferencesKey("chat_pins")

    /** See [ChatPins]. Kept when signing out, like the recovery key; replaced when another account signs in. */
    suspend fun chatPins(): ChatPins? =
        read(chatPinsKey)?.let { runCatching { json.decodeFromString<ChatPins>(it) }.getOrNull() }

    suspend fun setChatPins(pins: ChatPins?) = write(chatPinsKey, pins?.let { json.encodeToString(it) })

    /** Random passphrase for the Matrix SDK's encrypted SQLite store, created on first use. */
    suspend fun matrixStorePassphrase(): String {
        read(storePassKey)?.let { return it }
        val bytes = ByteArray(32).also { SecureRandom().nextBytes(it) }
        val pass = Base64.encodeToString(bytes, Base64.NO_WRAP)
        write(storePassKey, pass)
        return pass
    }

    /** Goes with the chat store it opens: the next one gets its own. */
    suspend fun forgetMatrixStorePassphrase() = write(storePassKey, null)

    /** Removes everything, and the key too: an old copy of the file can't be opened later. */
    suspend fun clear() {
        tokenLock.withLock {
            cachedToken = null
            context.dataStore.edit { it.clear() }
            // The next value saved makes a new one.
            synchronized(keyLock) {
                runCatching { KeyStore.getInstance("AndroidKeyStore").apply { load(null) }.deleteEntry(KEY_ALIAS) }
            }
        }
    }

    private suspend fun read(key: androidx.datastore.preferences.core.Preferences.Key<String>): String? {
        val stored = context.dataStore.data.first()[key] ?: return null
        // Never on the screen's thread: the Keystore can be slow to answer.
        return withContext(Dispatchers.IO) { runCatching { decrypt(stored) }.getOrNull() }
    }

    private suspend fun write(key: androidx.datastore.preferences.core.Preferences.Key<String>, value: String?) {
        context.dataStore.edit { prefs ->
            if (value == null) prefs.remove(key) else prefs[key] = encrypt(value)
        }
    }

    // ---- Keystore AES-GCM ----

    private val keyLock = Any()

    private fun key(): SecretKey = synchronized(keyLock) {
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        ks.getKey(KEY_ALIAS, null) as? SecretKey ?: newKey()
    }

    private fun newKey(): SecretKey {
        val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        gen.init(
            KeyGenParameterSpec.Builder(KEY_ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build(),
        )
        return gen.generateKey()
    }

    private fun encrypt(plain: String): String {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.ENCRYPT_MODE, key()) }
        val out = cipher.iv + cipher.doFinal(plain.toByteArray())
        return Base64.encodeToString(out, Base64.NO_WRAP)
    }

    private fun decrypt(stored: String): String {
        val data = Base64.decode(stored, Base64.NO_WRAP)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, data, 0, 12))
        return String(cipher.doFinal(data, 12, data.size - 12))
    }

    private companion object {
        const val KEY_ALIAS = "vindhu_session_key"
    }
}
