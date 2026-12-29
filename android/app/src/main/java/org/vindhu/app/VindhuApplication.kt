package org.vindhu.app

import android.app.Application
import android.content.Context
import org.vindhu.app.chat.ChatService
import org.vindhu.app.chat.DemoChatService
import org.vindhu.app.chat.MatrixChatService
import org.vindhu.app.data.ApiClient
import org.vindhu.app.data.Connectivity
import org.vindhu.app.data.DemoRepository
import org.vindhu.app.data.VindhuRepository
import org.vindhu.app.data.RemoteRepository
import org.vindhu.app.data.SessionStore
import org.vindhu.app.data.ThemeSettings
import org.vindhu.app.notifications.Notifications
import org.vindhu.app.notifications.PhoneAddress
import org.vindhu.app.ui.screens.PhotoMemory
import org.vindhu.app.ui.screens.WhatsNew
import kotlinx.coroutines.flow.MutableSharedFlow

class VindhuApplication : Application() {
    lateinit var container: AppContainer
        private set

    override fun onCreate() {
        super.onCreate()
        container = AppContainer(this)
        container.notifications.started()
    }
}

class AppContainer(context: Context) {
    val store = SessionStore(context)
    val themeSettings = ThemeSettings(context)
    val whatsNew = WhatsNew(context)
    /** Fires when the API rejects the saved token while the app is in use (see [AppViewModel]). */
    val tokenRejected = MutableSharedFlow<Unit>(extraBufferCapacity = 1)
    val api = ApiClient(BuildConfig.API_URL, { store.apiToken() }, { tokenRejected.tryEmit(Unit) })
    /** Online/offline, for retrying when the connection comes back. */
    val connectivity = Connectivity(context)
    private val remote = RemoteRepository(api)
    private val matrixChat = MatrixChatService(context, api, store, connectivity.online)
    val notifications = Notifications(context, api, store, PhoneAddress.of(context))

    private val discoverPrefs = context.applicationContext.getSharedPreferences("discover", Context.MODE_PRIVATE)

    private var demoRepo = DemoRepository()
    private var demoChat = DemoChatService()

    var demo: Boolean = false
        private set

    val repository: VindhuRepository get() = if (demo) demoRepo else remote
    val chat: ChatService get() = if (demo) demoChat else matrixChat

    fun enterDemo() {
        demoRepo = DemoRepository()
        demoChat = DemoChatService()
        demo = true
    }

    /**
     * Explicit sign-out: like [sessionExpired], chats stay on this phone for the same account.
     * Signing in as someone else removes them (see [signedInAs]).
     */
    suspend fun signOut() = sessionExpired()

    /** What someone looked for in Discover is theirs too. */
    private fun forgetFilters() = discoverPrefs.edit().clear().apply()

    /** Account deletion: everything on this phone goes, chats included. */
    suspend fun wipe() {
        PhotoMemory.clear()
        if (!demo) {
            // The keys go first: without them the chat files can't be opened, even if the app is
            // closed while the rest waits for a connection. Again at the end for anything a chat
            // setup under way saved in between.
            store.clear()
            notifications.wipe()
            matrixChat.signOut()
            store.clear()
            forgetFilters()
        }
        demo = false
    }

    /**
     * The API rejected the token (expired or revoked). Only the token is forgotten: chats, their
     * keys and the recovery key stay, so signing in again restores everything.
     */
    suspend fun sessionExpired() {
        PhotoMemory.clear()
        if (!demo) {
            // The token first: without one nothing can start chat again (see MatrixChatService.client).
            store.setApiToken(null)
            notifications.signedOut()
            matrixChat.pause()
        }
        demo = false
    }

    /** Signed in as [matrixUserId]: chats kept from a different account are removed. */
    suspend fun signedInAs(matrixUserId: String) {
        PhotoMemory.clear()
        if (demo) return
        val filtersOf = discoverPrefs.getString("owner", null) ?: store.matrixSession()?.userId
        if (filtersOf != null && filtersOf != matrixUserId) forgetFilters()
        discoverPrefs.edit().putString("owner", matrixUserId).apply()
        matrixChat.forgetOtherAccount(matrixUserId)
    }
}
