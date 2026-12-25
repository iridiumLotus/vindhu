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
import org.vindhu.app.data.userMessage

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

    /** Who is signed in. Null while that isn't known yet, and when it's nobody ([signedOut]). */
    @Volatile private var account: String? = null
    @Volatile private var nobody = false

    /** The server and Google know what's wanted here. If not, it's tried again when the app is next opened. */
    @Volatile private var settled = false

    /** The app is on screen: what's new shows there. */
    @Volatile private var inFront = false

    // Each account's own choice stays when it signs out: signing in again brings notifications back.
    private fun wants(id: String) = prefs.getBoolean("wanted.$id", false)
    private fun setWants(id: String, value: Boolean) = prefs.edit(commit = true) { putBoolean("wanted.$id", value) }

    /** The address the server may still have for this phone. */
    private var told: String?
        get() = prefs.getString("told", null)
        set(value) = prefs.edit(commit = true) { putString("told", value) }

    /** Whose notifications the server has said come here. */
    private var toldFor: String?
        get() = prefs.getString("toldFor", null)
        set(value) = prefs.edit(commit = true) { putString("toldFor", value) }

    /** Android has asked for its permission here before. */
    var phoneAsked: Boolean
        get() = prefs.getBoolean("phoneAsked", false)
        set(value) = prefs.edit { putBoolean("phoneAsked", value) }

    /** Google has given this phone an address, and hasn't said it's forgotten. */
    private var live: Boolean
        get() = prefs.getBoolean("live", false)
        set(value) = prefs.edit(commit = true) { putBoolean("live", value) }

    /** Whether this app and this server can do notifications at all. */
    val offered: StateFlow<Boolean> get() = _offered
    private val _offered = MutableStateFlow(false)

    /** Kept on the phone too, for when Google starts the app to pass something on. */
    val on: StateFlow<Boolean> get() = _on
    private val _on = MutableStateFlow(prefs.getBoolean("on", false))
    private fun setOn(value: Boolean) {
        prefs.edit(commit = true) { putBoolean("on", value) }
        _on.value = value
    }

    /** Being turned on right now. */
    val busy: StateFlow<Boolean> get() = _busy
    private val _busy = MutableStateFlow(false)

    /** The one time the app itself asks whether to turn them on. */
    val asking: StateFlow<Boolean> get() = _asking
    private val _asking = MutableStateFlow(false)

    /** The phone's settings don't allow them. */
    val blocked = MutableStateFlow(false)

    /** Why turning them on didn't work. */
    val problem = MutableStateFlow<String?>(null)

    /** Signed in as [userId], on a server that can notify [platforms]. */
    fun signedIn(userId: String, platforms: List<String>) {
        account = userId
        nobody = false
        _offered.value = address != null && "android" in platforms
        _asking.value = _offered.value && !wants(userId) && !prefs.getBoolean("asked.$userId", false)
        scope.launch { update() }
    }

    /** Signed out of this phone, or found so when the app starts. */
    fun signedOut() {
        account = null
        nobody = true
        setOn(false)
        forgetQuestions()
        scope.launch { update() }
    }

    /** The account is deleted: nothing about it stays here. The server has forgotten the phone with it. */
    fun wipe() {
        account?.let { prefs.edit(commit = true) { remove("wanted.$it").remove("asked.$it") } }
        signedOut()
    }

    private fun forgetQuestions() {
        _asking.value = false
        blocked.value = false
        problem.value = null
        manager.cancel(ID)
    }

    fun answered() {
        account?.let { prefs.edit { putBoolean("asked.$it", true) } }
        _asking.value = false
    }

    /** Needs the phone's permission first (see `rememberTurnOn`). Goes on when the screen is left. */
    fun turnOn() {
        answered()
        setWants(account ?: return, true)
        _busy.value = true
        scope.launch {
            try {
                update()
            } finally {
                _busy.value = false
            }
        }
    }

    fun turnOff() {
        answered()
        account?.let { setWants(it, false) }
        setOn(false)
        manager.cancel(ID)
        scope.launch { update() }
    }

    fun isBlocked() {
        answered()
        blocked.value = true
    }

    /** Off to the phone's settings to allow them: they're on as soon as that's done. */
    fun wantOnceAllowed() {
        answered()
        account?.let { setWants(it, true) }
    }

    /** Makes the server's and Google's side fit what's wanted and allowed here. */
    private suspend fun update() = turn.withLock {
        val who = account
        if (who == null) {
            if (nobody) settled = stop()
            return@withLock
        }
        if (!shouldBeOn()) {
            setOn(false)
            settled = stop()
            return@withLock
        }
        // It's on once the server has said so. After that, no connection for a moment changes nothing.
        setOn(toldFor == who)
        try {
            settled = tell(who)
            if (settled && account == who && wants(who)) setOn(true)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            settled = false
            if (account == who && wants(who) && toldFor != who) {
                setWants(who, false)
                setOn(false)
                problem.value = e.userMessage("Couldn't turn on notifications. Try again.")
                // The server may have heard it even so, or still have this phone for someone else.
                settled = stop()
            }
        }
    }

    private fun shouldBeOn(): Boolean = _offered.value && account?.let { wants(it) } == true && allowed()

    /** False when [who] signed out or turned them off meanwhile, so the server wasn't told. */
    private suspend fun tell(who: String): Boolean {
        val token = store.apiToken()
        if (address == null || token == null || account != who) return false
        val mine = address.get()
        live = true
        if (account != who || !wants(who)) return false
        told?.let { if (it != mine) api.notificationsOff(it) }
        told = mine
        api.notificationsOn(mine, token)
        toldFor = who
        return true
    }

    /** Whether both have forgotten this phone. Google's part is enough for nothing more to arrive. */
    private suspend fun stop(): Boolean {
        toldFor = null
        val google = !live || quietly { address?.forget(); live = false }
        val server = told?.let { quietly { api.notificationsOff(it); told = null } } ?: true
        return google && server
    }

    fun shown() {
        inFront = true
        manager.cancel(ID)
        // They may be back from the phone's settings, or have a connection again.
        if ((account != null || nobody) && (!settled || on.value != shouldBeOn())) scope.launch { update() }
    }

    fun hidden() {
        inFront = false
    }

    /** Called when the app starts, on screen or not: an address that is in use has to be kept up. */
    fun started() {
        if (live && on.value) address?.keep()
    }

    /** Google says what this phone's address is, which it also does when it's the same one. */
    fun addressIs(current: String) {
        if (current != told && on.value) scope.launch { update() }
    }

    /** There's something new. Not called on the screen's thread. */
    fun news() {
        if (inFront || !on.value || !allowed()) return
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
