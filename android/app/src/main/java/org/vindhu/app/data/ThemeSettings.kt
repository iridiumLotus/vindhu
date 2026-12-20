package org.vindhu.app.data

import android.content.Context
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map

/** Light or dark appearance. System follows the phone's own dark-mode setting. */
enum class ThemeMode { System, Light, Dark }

// A separate, unencrypted store: the choice isn't secret, and signing out (which clears the
// session store) shouldn't reset it.
private val Context.settingsStore by preferencesDataStore(name = "settings")

class ThemeSettings(private val context: Context) {
    private val key = stringPreferencesKey("theme_mode")

    val mode: Flow<ThemeMode> = context.settingsStore.data.map { prefs ->
        prefs[key]?.let { saved -> ThemeMode.entries.firstOrNull { it.name == saved } } ?: ThemeMode.System
    }

    suspend fun set(mode: ThemeMode) {
        context.settingsStore.edit { it[key] = mode.name }
    }
}
