package org.vindhu.app.notifications

import android.content.Context
import com.google.android.gms.tasks.Task
import com.google.firebase.FirebaseApp
import com.google.firebase.FirebaseOptions
import com.google.firebase.installations.FirebaseInstallations
import com.google.firebase.messaging.FirebaseMessaging
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withTimeoutOrNull
import org.vindhu.app.BuildConfig
import org.vindhu.app.VindhuApplication
import org.vindhu.app.data.FriendlyException
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

/** Where notifications for this phone can be sent. */
interface PhoneAddress {
    suspend fun get(): String
    /** Nothing sent to the address arrives any more. */
    suspend fun forget()
    /** Keeps an address in use working. */
    fun keep() {}

    companion object {
        /** Null in a build without Firebase settings (see app/build.gradle.kts): it has no notifications. */
        fun of(context: Context): PhoneAddress? = when {
            BuildConfig.FIREBASE_PROJECT.isNotEmpty() -> FirebaseAddress(context.applicationContext)
            BuildConfig.DEBUG -> TestAddress
            else -> null
        }
    }
}

/**
 * Google's Firebase Cloud Messaging. It starts only when someone turns notifications on: its own
 * start-up at every launch is taken out of the manifest, and so are its statistics.
 */
private class FirebaseAddress(private val context: Context) : PhoneAddress {
    private fun app(): FirebaseApp = synchronized(this) {
        FirebaseApp.getApps(context).firstOrNull { it.isDefaultApp } ?: FirebaseApp.initializeApp(
            context,
            FirebaseOptions.Builder()
                .setProjectId(BuildConfig.FIREBASE_PROJECT)
                .setApplicationId(BuildConfig.FIREBASE_APP)
                .setApiKey(BuildConfig.FIREBASE_KEY)
                .setGcmSenderId(BuildConfig.FIREBASE_SENDER)
                .build(),
        )
    }

    override suspend fun get(): String = inTime {
        FirebaseMessaging.getInstance().register().finished()
        FirebaseInstallations.getInstance(it).id.finished()
    }

    override suspend fun forget() = inTime {
        FirebaseMessaging.getInstance().unregister().finished()
        // Google's number for this phone goes too. Turning them on again makes a new one.
        FirebaseInstallations.getInstance(it).delete().finished()
        Unit
    }

    private suspend fun <T : Any> inTime(work: suspend (FirebaseApp) -> T): T {
        val done = try {
            withTimeoutOrNull(30_000) { work(app()) }
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            null
        }
        // A phone without Google Play services, or no connection.
        return done ?: throw FriendlyException("Couldn't turn on notifications. They need Google Play services and a connection.")
    }

    override fun keep() {
        app()
    }
}

/** Debug builds without Firebase settings: everything but Google can be tried. */
private object TestAddress : PhoneAddress {
    override suspend fun get() = "test-phone-" + android.os.Process.myUid()
    override suspend fun forget() = Unit
}

private suspend fun <T> Task<T>.finished(): T = suspendCancellableCoroutine { waiting ->
    addOnCompleteListener { task ->
        val problem = task.exception
        when {
            problem != null -> waiting.resumeWithException(problem)
            task.isCanceled -> waiting.resumeWithException(java.io.IOException("cancelled"))
            else -> waiting.resume(task.result)
        }
    }
}

/** What Google calls. There's nothing in a message to read: that it came is all it says. */
class NewsService : FirebaseMessagingService() {
    private val notifications get() = (application as VindhuApplication).container.notifications

    override fun onMessageReceived(message: RemoteMessage) = notifications.news()

    override fun onRegistered(installationId: String) = notifications.addressIs(installationId)
}
