package org.vindhu.app

import android.content.res.Configuration
import android.graphics.Color
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.platform.LocalUriHandler
import androidx.lifecycle.DEFAULT_ARGS_KEY
import androidx.lifecycle.ViewModel
import androidx.lifecycle.createSavedStateHandle
import androidx.lifecycle.viewmodel.CreationExtras
import androidx.lifecycle.viewmodel.MutableCreationExtras
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewmodel.compose.viewModel
import org.vindhu.app.ui.AppViewModel
import org.vindhu.app.ui.DemoStart
import org.vindhu.app.ui.SafeUriHandler
import org.vindhu.app.ui.VindhuRoot
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import org.vindhu.app.data.DemoData
import org.vindhu.app.data.ThemeMode
import org.vindhu.app.ui.theme.VindhuTheme

/**
 * Launch extras (used by the screenshot pipeline and handy for store review):
 *   -e demo welcome|discover|detail|interests|chats|chat|me|profile   start in demo mode on that screen
 *   -e theme dark|light                                        force a theme (overrides the Me → Appearance choice)
 *   -e as woman                                                demo as a woman, seeing men's profiles
 */
class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        val forcedDark = when (intent.getStringExtra("theme")) {
            "dark" -> true
            "light" -> false
            else -> null
        }
        val container = (application as VindhuApplication).container
        // Read the saved appearance once up front so the first frame is already in the right theme.
        val savedMode = runBlocking { container.themeSettings.mode.first() }
        val systemDark = (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
        applySystemBars(forcedDark ?: savedMode.isDark(systemDark))
        super.onCreate(savedInstanceState)
        // The launch splash is the start screen's empty circle (res/drawable/splash_tile.xml): hand over
        // without the default fade, so the logo animation continues it seamlessly.
        if (android.os.Build.VERSION.SDK_INT >= 31) splashScreen.setOnExitAnimationListener { it.remove() }

        // Demo mode (sample profiles, no server) is for screenshots and UI work only: release builds ignore it.
        val demo = intent.getStringExtra("demo")?.takeIf { BuildConfig.DEBUG }?.let { arg ->
            DemoStart.entries.firstOrNull { it.name.equals(arg, ignoreCase = true) } ?: DemoStart.Discover
        }
        if (demo != null) DemoData.asWoman = intent.getStringExtra("as") == "woman"

        setContent {
            val vm: AppViewModel = viewModel(factory = object : ViewModelProvider.Factory {
                @Suppress("UNCHECKED_CAST")
                override fun <T : ViewModel> create(modelClass: Class<T>, extras: CreationExtras): T {
                    // Only what Android saved itself counts: the launch extras can come from any app on the phone.
                    val own = MutableCreationExtras(extras).apply { set(DEFAULT_ARGS_KEY, Bundle()) }
                    return AppViewModel(container, demo, own.createSavedStateHandle()) as T
                }
            })
            val mode by container.themeSettings.mode.collectAsState(initial = savedMode)
            val dark = forcedDark ?: mode.isDark(isSystemInDarkTheme())
            // Status and navigation bar icons follow the app's theme, not just the phone's.
            LaunchedEffect(dark) { applySystemBars(dark) }
            val links = SafeUriHandler(this, LocalUriHandler.current)
            CompositionLocalProvider(LocalUriHandler provides links) {
                VindhuTheme(dark = dark) { VindhuRoot(vm) }
            }
        }
    }

    override fun onStart() {
        super.onStart()
        (application as VindhuApplication).container.notifications.shown()
    }

    override fun onStop() {
        (application as VindhuApplication).container.notifications.hidden()
        super.onStop()
    }

    private fun applySystemBars(dark: Boolean) {
        if (dark) {
            enableEdgeToEdge(SystemBarStyle.dark(Color.TRANSPARENT), SystemBarStyle.dark(Color.TRANSPARENT))
        } else {
            enableEdgeToEdge(
                SystemBarStyle.light(Color.TRANSPARENT, Color.TRANSPARENT),
                SystemBarStyle.light(Color.TRANSPARENT, Color.TRANSPARENT),
            )
        }
    }
}

private fun ThemeMode.isDark(systemDark: Boolean): Boolean = when (this) {
    ThemeMode.System -> systemDark
    ThemeMode.Light -> false
    ThemeMode.Dark -> true
}
