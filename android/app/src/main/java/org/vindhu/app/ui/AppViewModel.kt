package org.vindhu.app.ui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import org.vindhu.app.AppContainer
import org.vindhu.app.data.ApiException
import org.vindhu.app.data.IdCheckOffer
import org.vindhu.app.data.Profile
import org.vindhu.app.data.userMessage

sealed interface AppState {
    data object Loading : AppState
    data object SignedOut : AppState
    /** Signed in but hasn't agreed to the current terms: nothing else opens first. [profile] is null when signing up. */
    data class NeedsTerms(val profile: Profile?) : AppState
    data object NeedsProfile : AppState
    data class Ready(val me: Profile) : AppState
    /**
     * Signed in, but the account couldn't be loaded (no connection, or the server is down). Never
     * shown as signed out, so nobody is sent to sign-up and makes a second account by mistake.
     */
    data class CantConnect(val message: String) : AppState
}

/** Screens a demo launch can open on (used for store screenshots: `adb shell am start -e demo chats ...`). */
enum class DemoStart { Discover, Detail, Interests, Chats, Chat, Photo, Verify, Me, IdCheck, GetVerified, Feedback, Welcome, Terms, Profile }

class AppViewModel(val container: AppContainer, launchDemo: DemoStart? = null) : ViewModel() {
    var state by mutableStateOf<AppState>(AppState.Loading)
        private set

    var demoStart by mutableStateOf<DemoStart?>(null)
        private set

    var error by mutableStateOf<String?>(null)

    /** Set when signed-out screens should open straight on the email step (see [signInAgain]). */
    var openSignIn by mutableStateOf(false)

    /**
     * Someone just made their profile: the "Verified" badge is offered once, before anything else opens. Not kept, so it never comes back.
     * Above `init`, which sets it straight away.
     */
    var offeringIdCheck by mutableStateOf(false)
        private set

    init {
        if (launchDemo != null) {
            startDemo(launchDemo)
        } else {
            viewModelScope.launch {
                state = if (container.store.apiToken() == null) AppState.SignedOut.also { container.notifications.signedOut() } else loadMe()
            }
        }
        // The server rejected our token while the app was open: sign out (chats stay on the phone).
        viewModelScope.launch {
            container.tokenRejected.collect {
                if (state is AppState.Ready || state is AppState.NeedsProfile || state is AppState.NeedsTerms) {
                    container.sessionExpired()
                    state = AppState.SignedOut
                }
            }
        }
        // Try again by itself when the connection comes back.
        viewModelScope.launch {
            container.connectivity.online.collect { online ->
                if (online && state is AppState.CantConnect) retry()
            }
        }
    }

    /** Whose screens these are: what Android saved of someone else's is never restored for them. */
    var userId by mutableStateOf("")
        private set

    /** Null when the server doesn't offer ID checks. */
    var idCheck by mutableStateOf<IdCheckOffer?>(null)
        private set

    fun idCheckOfferDone() { offeringIdCheck = false }

    private suspend fun loadMe(): AppState = try {
        offeringIdCheck = false
        val me = container.repository.me()
        container.signedInAs(me.matrixUserId)
        userId = me.userId
        idCheck = me.idCheck
        if (!container.demo) container.notifications.signedIn(me.userId, me.notifications)
        if (me.termsAccepted) signedInState(me.profile) else AppState.NeedsTerms(me.profile)
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        // Only a rejected token signs out. Anything else (offline, server down) keeps the session.
        if (e is ApiException && e.status == 401) {
            container.sessionExpired()
            AppState.SignedOut
        } else {
            AppState.CantConnect(e.userMessage("Couldn't reach Vindhu. Check your connection."))
        }
    }

    private fun signedInState(profile: Profile?) = profile?.let { AppState.Ready(it) } ?: AppState.NeedsProfile

    /** Loads the account again after [AppState.CantConnect]. */
    fun retry() {
        if (state !is AppState.CantConnect) return
        state = AppState.Loading
        viewModelScope.launch { state = loadMe() }
    }

    fun startDemo(start: DemoStart = DemoStart.Discover) {
        container.enterDemo()
        demoStart = start
        viewModelScope.launch {
            state = when (start) {
                DemoStart.Welcome -> AppState.SignedOut
                DemoStart.Terms -> AppState.NeedsTerms(null)
                DemoStart.Profile -> AppState.NeedsProfile
                else -> loadMe()
            }
            offeringIdCheck = start == DemoStart.GetVerified
        }
    }

    fun onSignedIn(token: String) {
        viewModelScope.launch {
            container.store.setApiToken(token)
            state = loadMe()
        }
    }

    /** "I agree" on the terms screen. Throws when the server couldn't be told, and stays there. */
    suspend fun acceptTerms() {
        val profile = (state as? AppState.NeedsTerms ?: return).profile
        container.repository.acceptTerms()
        if (state is AppState.NeedsTerms) state = signedInState(profile)
    }

    fun onProfileSaved(profile: Profile) {
        // A first profile, not a changed one.
        if (state == AppState.NeedsProfile) offeringIdCheck = idCheck?.left == true && !profile.idChecked
        state = AppState.Ready(profile)
    }

    /** While the server is told about a break starting or ending. */
    var changingBreak by mutableStateOf(false)
        private set

    fun setPaused(paused: Boolean) {
        if (changingBreak) return
        changingBreak = true
        viewModelScope.launch {
            runCatching { container.repository.setPaused(paused) }
                .onSuccess { (state as? AppState.Ready)?.let { state = AppState.Ready(it.me.copy(paused = paused)) } }
                .onFailure { error = it.userMessage("Couldn't change that. Check your connection and try again.") }
            changingBreak = false
        }
    }

    /** The profile has changed on the server (the badge is there). Tried again by whoever asks, if it can't be read now. */
    suspend fun reloadProfile() {
        val profile = container.repository.me().profile ?: return
        if (state is AppState.Ready) state = AppState.Ready(profile)
    }

    /** While the server is told about seeing only verified people. */
    var changingCheckedOnly by mutableStateOf(false)
        private set

    fun setCheckedOnly(on: Boolean, onChanged: () -> Unit) {
        if (changingCheckedOnly) return
        changingCheckedOnly = true
        viewModelScope.launch {
            runCatching { container.repository.setCheckedOnly(on) }
                .onSuccess {
                    (state as? AppState.Ready)?.let { state = AppState.Ready(it.me.copy(checkedOnly = on)) }
                    onChanged()
                }
                .onFailure { error = it.userMessage("Couldn't change that. Check your connection and try again.") }
            changingCheckedOnly = false
        }
    }

    /**
     * A fresh sign-in is needed (e.g. to move chats to this phone). Only the API token is
     * forgotten: chats and their keys stay on this phone.
     */
    fun signInAgain() {
        viewModelScope.launch {
            state = AppState.Loading
            container.sessionExpired()
            demoStart = null
            openSignIn = true
            state = AppState.SignedOut
        }
    }

    /** [wipe] (account deletion) also removes the chats kept on this phone. */
    fun signOut(wipe: Boolean = false) {
        viewModelScope.launch {
            // Shown at once: a chat setup under way is finished first, which can take a moment.
            state = AppState.Loading
            if (wipe) container.wipe() else container.signOut()
            demoStart = null
            state = AppState.SignedOut
        }
    }

    /** The account is being deleted: the screens are covered until the server answers. */
    var deleting by mutableStateOf(false)
        private set

    fun deleteAccount() {
        if (deleting) return
        deleting = true
        viewModelScope.launch {
            runCatching { container.repository.deleteAccount() }
                .onFailure { error = it.userMessage("Couldn't delete your account. Try again.") }
                .onSuccess { signOut(wipe = true) }
            deleting = false
        }
    }
}
