package org.vindhu.app.notifications

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.core.content.edit
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import org.vindhu.app.MainActivity
import org.vindhu.app.R
import org.vindhu.app.data.ApiClient
import org.vindhu.app.data.SessionStore

/**
 * "You have something new in Vindhu": a new interest, match or message, without saying which, or
 * from whom. Off until the person turns it on, and nothing of Google's runs before that.
 *
 * Google only passes on that there is something new. The words are written here.
 */
class Notifications(
    context: Context,
    private val api: ApiClient,
    private val store: SessionStore,
    private val address: PhoneAddress?,
) {
    private val context = context.applicationContext
    private val prefs = this.context.getSharedPreferences("notifications", Context.MODE_PRIVATE)
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val manager = NotificationManagerCompat.from(this.context)

    /** One change at a time, or signing out and in again could leave the server with the wrong answer. */
    private val turn = Mutex()

    /** Who is signed in, once that's known. */
    @Volatile private var account: String? = null

    /** The account that turned them on here. Kept when signing out: signing in again brings them back. */
    private var wantedBy: String?
        get() = prefs.getString("wanted_by", null)
        set(value) = prefs.edit(commit = true) { putString("wanted_by", value) }

    /** The address the server may still have for this phone. */
    private var told: String?
        get() = prefs.getString("told", null)
        set(value) = prefs.edit(commit = true) { putString("told", value) }

    /** Whether this app and this server can do notifications at all. */
    val offered: StateFlow<Boolean> get() = _offered
    private val _offered = MutableStateFlow(false)

    val on: StateFlow<Boolean> get() = _on
    private val _on = MutableStateFlow(false)

    /** The one time the app itself asks whether to turn them on. */
    val asking: StateFlow<Boolean> get() = _asking
    private val _asking = MutableStateFlow(false)

    /** The app is on screen: what's new shows there. */
    @Volatile private var inFront = false

    /** Signed in as [userId], on a server that can notify [platforms]. */
    fun signedIn(userId: String, platforms: List<String>) {
        account = userId
        // Someone else's choice doesn't count for this account.
        if (wantedBy != userId) wantedBy = null
        _offered.value = address != null && "android" in platforms
        _asking.value = _offered.value && wantedBy == null && prefs.getString("asked", null) != userId
        scope.launch { update() }
    }

    fun answered() {
        prefs.edit { putString("asked", account) }
        _asking.value = false
    }

    /** Makes the server's side fit what's wanted and allowed here. Tried again at the next start when it fails. */
    private suspend fun update() = turn.withLock {
        val wanted = _offered.value && account != null && wantedBy == account && allowed()
        _on.value = wanted
        quietly { if (wanted) tell() else if (told != null) untell(store.apiToken()) }
    }

    private suspend fun tell() {
        val mine = address?.get() ?: return
        told = mine
        api.notificationsOn(mine)
    }

    private suspend fun untell(token: String?) {
        val removed = token != null && quietly { api.notificationsOff(token) }
        // Google stops passing them on to this phone, also when the server couldn't be told.
        val forgotten = quietly { address?.forget() }
        if (removed || forgotten) told = null
    }

    /** Needs the phone's permission first (see `rememberTurnOn`). Throws when it didn't work, and stays off. */
    suspend fun turnOn() {
        answered()
        turn.withLock {
            tell()
            wantedBy = account
            _on.value = true
        }
    }

    fun turnOff() {
        answered()
        wantedBy = null
        _on.value = false
        manager.cancel(ID)
        scope.launch { update() }
    }

    /** Off to the phone's settings to allow them: they're on as soon as that's done. */
    fun wantOnceAllowed() {
        answered()
        wantedBy = account
    }

    /** Signed out of this phone; [token] is the sign-in that ended. */
    fun signedOut(token: String?) {
        account = null
        _on.value = false
        _asking.value = false
        manager.cancel(ID)
        if (told != null) scope.launch { turn.withLock { untell(token) } }
    }

    /** The account is deleted: nothing about it stays here. */
    fun wipe() {
        val leave = told != null
        account = null
        prefs.edit(commit = true) { clear() }
        _on.value = false
        _asking.value = false
        manager.cancel(ID)
        if (leave) scope.launch { turn.withLock { quietly { address?.forget() } } }
    }

    fun shown() {
        inFront = true
        manager.cancel(ID)
        // They may be back from the phone's settings.
        if (account != null && _on.value != (_offered.value && wantedBy == account && allowed())) scope.launch { update() }
    }

    fun hidden() {
        inFront = false
    }

    /** Called when the app starts, on screen or not: an address that is in use has to be kept up. */
    fun started() {
        if (told != null) address?.keep()
    }

    /** Google says what this phone's address is, which it also does when it's the same one. */
    fun addressIs(current: String) {
        if (current != told && account != null && wantedBy == account) scope.launch { update() }
    }

    /** There's something new. Not called on the screen's thread. */
    fun news() {
        if (inFront || wantedBy == null || !allowed()) return
        if (runBlocking { store.apiToken() } == null) return
        show()
    }

    /** Whether the phone lets the app show them. */
    fun allowed(): Boolean {
        val permitted = Build.VERSION.SDK_INT < 33 ||
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
        return permitted && manager.areNotificationsEnabled() &&
            manager.getNotificationChannel(CHANNEL)?.importance != NotificationManager.IMPORTANCE_NONE
    }

    private fun show() {
        manager.createNotificationChannel(NotificationChannel(CHANNEL, "Interests, matches and messages", NotificationManager.IMPORTANCE_DEFAULT))
        val open = PendingIntent.getActivity(
            context, 0,
            Intent(context, MainActivity::class.java).setAction(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        val notification = NotificationCompat.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle("You have something new in Vindhu")
            .setContentIntent(open)
            .setAutoCancel(true)
            .build()
        try {
            manager.notify(ID, notification)
        } catch (_: SecurityException) {
            // Turned off in the phone's settings a moment ago.
        }
    }

    /** Whether [work] went through. */
    private suspend fun quietly(work: suspend () -> Unit): Boolean = try {
        work()
        true
    } catch (e: CancellationException) {
        throw e
    } catch (_: Exception) {
        false
    }

    private companion object {
        const val CHANNEL = "new"
        /** Always the same one: a newer notification takes the place of the one before. */
        const val ID = 1
    }
}
