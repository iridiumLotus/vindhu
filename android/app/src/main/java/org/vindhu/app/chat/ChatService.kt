package org.vindhu.app.chat

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Shader
import android.util.Base64
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import org.vindhu.app.BuildConfig
import org.vindhu.app.data.ApiException
import org.matrix.rustcomponents.sdk.QueueWedgeError
import org.matrix.rustcomponents.sdk.ShieldState
import uniffi.matrix_sdk_ui.TimelineEventShieldStateCode
import uniffi.matrix_sdk_crypto.CollectStrategy
import java.io.ByteArrayOutputStream
import java.security.SecureRandom
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.SupervisorJob
import org.matrix.rustcomponents.sdk.SessionVerificationController
import org.matrix.rustcomponents.sdk.SessionVerificationControllerDelegate
import org.matrix.rustcomponents.sdk.SessionVerificationData
import org.matrix.rustcomponents.sdk.SessionVerificationRequestDetails
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.update
import org.matrix.rustcomponents.sdk.ClientException
import org.matrix.rustcomponents.sdk.EventOrTransactionId
import org.matrix.rustcomponents.sdk.SendQueueRoomErrorListener
import org.matrix.rustcomponents.sdk.SendTarget
import org.matrix.rustcomponents.sdk.RoomListServiceState
import org.matrix.rustcomponents.sdk.RoomListServiceStateListener
import org.matrix.rustcomponents.sdk.SyncServiceState
import org.matrix.rustcomponents.sdk.SyncServiceStateObserver
import org.matrix.rustcomponents.sdk.TaskHandle
import org.matrix.rustcomponents.sdk.IdentityStatusChange
import org.matrix.rustcomponents.sdk.IdentityStatusChangeListener
import uniffi.matrix_sdk_crypto.IdentityState
import org.vindhu.app.data.FriendlyException
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference
import java.util.concurrent.atomic.AtomicInteger
import org.vindhu.app.data.ApiClient
import org.vindhu.app.data.ChatMessage
import org.vindhu.app.data.ChatPhoto
import org.vindhu.app.data.PreparedPhoto
import org.vindhu.app.data.markFromHtml
import org.vindhu.app.data.markToHtml
import org.matrix.rustcomponents.sdk.ImageInfo
import org.matrix.rustcomponents.sdk.MediaSource
import org.matrix.rustcomponents.sdk.ThumbnailInfo
import org.matrix.rustcomponents.sdk.UploadParameters
import org.matrix.rustcomponents.sdk.UploadSource
import org.vindhu.app.data.DemoData
import org.vindhu.app.data.Match
import org.vindhu.app.data.MatrixCredentials
import org.vindhu.app.data.SessionStore
import org.vindhu.app.data.StoredMatrixSession
import org.matrix.rustcomponents.sdk.Client
import org.matrix.rustcomponents.sdk.ClientBuilder
import org.matrix.rustcomponents.sdk.CreateRoomParameters
import org.matrix.rustcomponents.sdk.EventSendState
import org.matrix.rustcomponents.sdk.EventTimelineItem
import org.matrix.rustcomponents.sdk.Membership
import org.matrix.rustcomponents.sdk.MembershipState
import org.matrix.rustcomponents.sdk.RoomInfo
import org.matrix.rustcomponents.sdk.RoomInfoListener
import uniffi.matrix_sdk_base.EncryptionState
import org.matrix.rustcomponents.sdk.MsgLikeKind
import org.matrix.rustcomponents.sdk.Room
import org.matrix.rustcomponents.sdk.RoomPreset
import org.matrix.rustcomponents.sdk.RoomVisibility
import org.matrix.rustcomponents.sdk.Session
import org.matrix.rustcomponents.sdk.SlidingSyncVersion
import org.matrix.rustcomponents.sdk.SlidingSyncVersionBuilder
import org.matrix.rustcomponents.sdk.SqliteStoreBuilder
import org.matrix.rustcomponents.sdk.SyncService
import org.matrix.rustcomponents.sdk.Timeline
import org.matrix.rustcomponents.sdk.TimelineDiff
import org.matrix.rustcomponents.sdk.TimelineItem
import org.matrix.rustcomponents.sdk.TimelineItemContent
import org.matrix.rustcomponents.sdk.TimelineListener
import org.matrix.rustcomponents.sdk.messageEventContentFromHtml
import org.matrix.rustcomponents.sdk.messageEventContentFromMarkdown
import org.matrix.rustcomponents.sdk.MessageType
import org.matrix.rustcomponents.sdk.AuthData
import org.matrix.rustcomponents.sdk.AuthDataPasswordDetails
import org.matrix.rustcomponents.sdk.CrossSigningResetAuthType
import org.matrix.rustcomponents.sdk.EnableRecoveryProgress
import org.matrix.rustcomponents.sdk.EnableRecoveryProgressListener
import org.matrix.rustcomponents.sdk.Encryption
import org.matrix.rustcomponents.sdk.ClientDelegate
import org.matrix.rustcomponents.sdk.RecoveryException
import uniffi.matrix_sdk_common.BackgroundTaskFailureReason
import org.matrix.rustcomponents.sdk.RecoveryState
import org.matrix.rustcomponents.sdk.VerificationState as DeviceVerificationState
import java.io.File
import java.io.IOException
import java.util.concurrent.ConcurrentHashMap
import org.matrix.rustcomponents.sdk.LatestEventValue
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.async
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.CompletableDeferred
import org.vindhu.app.data.isConnectionProblem

/** A message that couldn't be sent: its text, the mark of what it answered, and what to tell the person. */
data class Unsent(val text: String, val answered: String?, val why: String)

/** One chat per match. Messages are end-to-end encrypted by the Matrix SDK on this device. */
interface ChatService {
    fun messages(match: Match): Flow<List<ChatMessage>>
    /** Open chats, by match id, that have earlier messages than the ones shown so far (see [loadEarlier]). */
    val hasEarlier: StateFlow<Set<String>>
    /** Adds earlier messages to an open chat's [messages]. */
    suspend fun loadEarlier(match: Match)
    /** [replyTo]: the [mark] of the message it answers. */
    suspend fun send(match: Match, text: String, replyTo: String? = null)
    /** Sends a photo, encrypted like messages (only the two phones can open it). */
    suspend fun sendPhoto(match: Match, photo: PreparedPhoto)
    /** A chat photo, or its thumbnail, decrypted on this phone. */
    suspend fun photoBytes(photo: ChatPhoto, thumbnail: Boolean): ByteArray
    /** Try a message that failed to send (see [ChatMessage.failed]) again. */
    suspend fun retrySend(match: Match, messageId: String)
    /** Takes one of my messages back, for both of us. One that wasn't sent yet just goes away. */
    suspend fun unsend(match: Match, messageId: String)
    /** Accept the match's new security key (after checking with them) and resend held messages. */
    suspend fun trustNewIdentity(match: Match)
    /**
     * Matches whose security key changed since this phone last accepted it (verified or not), by
     * match id. Their chat holds sending until the user checks with them ([trustNewIdentity]).
     */
    val keyChanged: StateFlow<Set<String>>
    /** Take over the chat account from a previous phone. Needs a fresh sign-in. */
    suspend fun moveChatsToThisPhone()
    suspend fun signOut()

    // ---- Chat backup (see Backup.kt) ----
    val backup: StateFlow<BackupStatus>
    /** Signed by its own account, so matches' phones let it read their messages. */
    suspend fun phoneIsSigned(): Boolean = true
    /** A new recovery key the user should be offered to save; cleared with [recoveryKeySaveHandled]. */
    val recoveryKeyToSave: StateFlow<String?>
    fun recoveryKeySaveHandled()
    /** Not now: asks again the next time the app is opened. */
    fun recoveryKeyLater()
    suspend fun recoveryKey(): String?
    /** The signed-in chat account, or null if chat isn't set up on this phone. */
    suspend fun myUserId(): String?
    /** Unlocks the backup on this phone: old chats become readable and this phone is trusted again. */
    suspend fun restoreBackup(recoveryKey: String)
    /** No recovery key: start over with a new security key and a new backup. Old chats stay unreadable. */
    suspend fun startFresh()

    /**
     * Whether the match has opened chat at least once. Before that their phone has no keys, so a
     * message sent now could never be decrypted by them; the chat screen holds the composer.
     * Null while it can't be told yet (chat is still being set up on this phone, or no connection).
     */
    suspend fun matchHasChat(match: Match): Boolean?

    // ---- Between opening chats ----
    /**
     * Gets this phone ready for the user's matches without opening a chat: sets chat up the first
     * time (never moving it from another phone), so the other person can already write, and keeps
     * [waiting] and [unread] current. Fails quietly; opening a chat shows what's wrong.
     */
    suspend fun prepare(matches: List<Match>)
    /** Matches whose phone has no chat yet, by match id: nothing can be sent to them (see [matchHasChat]). */
    val waiting: StateFlow<Set<String>>
    /** Matches with a message that hasn't been seen on this phone, by match id. */
    val unread: StateFlow<Set<String>>
    /** The open chat's newest message from the match was on screen. Only this phone keeps track. */
    suspend fun markSeen(match: Match, timestamp: Long)
    /** Text typed but not sent, by match id. Only in memory, until signing out. */
    val drafts: MutableMap<String, String>
    /** The [ChatMessage.eventId] of the message being answered in each chat, by match id. Kept and forgotten like [drafts]. */
    val replies: MutableMap<String, String>
    /** Messages that couldn't be sent, by match id, until their chat takes them back into its text box. Forgotten like [drafts]. */
    val unsent: MutableStateFlow<Map<String, Unsent>>

    // ---- Emoji verification (see Verification.kt) ----
    val verification: StateFlow<VerificationState>
    suspend fun isVerified(match: Match): Boolean
    suspend fun startVerification(match: Match)
    suspend fun acceptVerification()
    /** The user's answer to "do these emoji match?". */
    suspend fun answerEmoji(match: Boolean)
    suspend fun cancelVerification()
    /** Close a finished, cancelled or failed verification card. */
    fun dismissVerification()
}

/** Chats are set up on another phone; the user must choose to move them here. */
class ChatsOnAnotherPhoneException : FriendlyException("Your chats are set up on another phone.")

/** Moving chats needs a recent sign-in. */
class FreshSignInRequiredException : FriendlyException("Sign in again with your email, then try again.")

/** The chat server asked us to slow down. */
class ChatRateLimitedException : FriendlyException("Too many tries. Please wait a few minutes and try again.")

/** The chat was closed: they unmatched or blocked, and the server removed the room. */
class ChatEndedException : FriendlyException("This chat has ended.")
class KeyChangedException : FriendlyException("Their security key changed. Check with them, then tap \"I checked\".")

/** The room isn't a private, encrypted chat between just the two of you, so it isn't used. */
class UntrustedChatException : FriendlyException("Something is wrong with this chat, so Vindhu won't use it. Please report it.")

/** The chat server the API pointed at isn't Vindhu's own. */
class WrongChatServerException : FriendlyException("Couldn't connect to Vindhu's chat server safely.")

/** Chat isn't set up on this phone yet, and the caller doesn't set it up (opening a chat does, and [ChatService.prepare]). */
private class NoChatYetException : Exception("Chat isn't set up on this phone yet.")

/** Signed out in the meantime: chat stays off until the next sign-in. */
private class SignedOutException : FriendlyException("You're signed out. Sign in again to open your chats.")

class DemoChatService : ChatService {
    private val conversations = ConcurrentHashMap<String, MutableStateFlow<List<ChatMessage>>>()

    private fun flowFor(id: String) =
        conversations.getOrPut(id) { MutableStateFlow(DemoData.conversations[id].orEmpty().map { it.copy(eventId = it.id) }) }

    override fun messages(match: Match): Flow<List<ChatMessage>> = flowFor(match.id)
    override val hasEarlier: StateFlow<Set<String>> = MutableStateFlow(emptySet())
    override suspend fun loadEarlier(match: Match) = Unit

    override suspend fun send(match: Match, text: String, replyTo: String?) {
        val flow = flowFor(match.id)
        val msg = ChatMessage("local-${System.nanoTime()}", text, true, System.currentTimeMillis(), pending = true, replyTo = replyTo)
        flow.value = flow.value + msg
        delay(400)
        flow.value = flow.value.map { if (it.id == msg.id) it.copy(pending = false, eventId = it.id) else it }
    }

    /** Demo photos stay in memory, keyed like real ones. */
    private val demoPhotos = ConcurrentHashMap<String, ByteArray>()

    override suspend fun sendPhoto(match: Match, photo: PreparedPhoto) {
        val flow = flowFor(match.id)
        val key = "demo-${System.nanoTime()}"
        demoPhotos[key] = photo.jpeg
        demoPhotos["$key-thumb"] = photo.thumb
        val msg = ChatMessage(
            "local-$key", "Photo", true, System.currentTimeMillis(), pending = true,
            photo = ChatPhoto(key, "$key-thumb", photo.width, photo.height),
        )
        flow.value = flow.value + msg
        delay(700)
        flow.value = flow.value.map { if (it.id == msg.id) it.copy(pending = false, eventId = it.id) else it }
    }

    override suspend fun photoBytes(photo: ChatPhoto, thumbnail: Boolean): ByteArray =
        demoPhotos[if (thumbnail) photo.thumbnail ?: photo.source else photo.source]
            ?: if (photo.source.startsWith("demo-")) samplePhoto(photo) else throw FriendlyException("Photo not found.")

    /** The sample chats' photos: a plain sunset, drawn here so the app needs no picture for it. */
    private fun samplePhoto(photo: ChatPhoto): ByteArray {
        val bitmap = Bitmap.createBitmap(photo.width, photo.height, Bitmap.Config.ARGB_8888)
        val h = photo.height.toFloat()
        val colors = intArrayOf(0xFF5B3A8C.toInt(), 0xFFF2A65A.toInt(), 0xFF1F6F8B.toInt(), 0xFF0B3C49.toInt())
        val paint = Paint().apply { shader = LinearGradient(0f, 0f, 0f, h, colors, floatArrayOf(0f, 0.6f, 0.62f, 1f), Shader.TileMode.CLAMP) }
        Canvas(bitmap).drawRect(0f, 0f, photo.width.toFloat(), h, paint)
        return ByteArrayOutputStream().also { bitmap.compress(Bitmap.CompressFormat.JPEG, 85, it) }.toByteArray()
    }

    override suspend fun retrySend(match: Match, messageId: String) {
        val flow = flowFor(match.id)
        flow.value = flow.value.map { if (it.id == messageId) it.copy(failed = false) else it }
    }

    override suspend fun unsend(match: Match, messageId: String) {
        val flow = flowFor(match.id)
        flow.value = flow.value.map { if (it.id == messageId) it.asRemoved() else it }
    }

    override suspend fun trustNewIdentity(match: Match) = Unit
    override val keyChanged: StateFlow<Set<String>> = MutableStateFlow(emptySet())
    override suspend fun moveChatsToThisPhone() = Unit
    override suspend fun signOut() = Unit
    override suspend fun matchHasChat(match: Match) = true
    override suspend fun prepare(matches: List<Match>) = Unit
    override val waiting: StateFlow<Set<String>> = MutableStateFlow(emptySet())
    override val unread: StateFlow<Set<String>> = MutableStateFlow(emptySet())
    override suspend fun markSeen(match: Match, timestamp: Long) = Unit
    override val drafts: MutableMap<String, String> = ConcurrentHashMap()
    override val replies: MutableMap<String, String> = ConcurrentHashMap()
    override val unsent = MutableStateFlow<Map<String, Unsent>>(emptyMap())

    override val backup: StateFlow<BackupStatus> = MutableStateFlow(BackupStatus.On)
    override val recoveryKeyToSave: StateFlow<String?> = MutableStateFlow(null)
    override fun recoveryKeySaveHandled() = Unit
    override fun recoveryKeyLater() = Unit
    override suspend fun recoveryKey(): String = "EsTb Qa7s 3kVp Xm2N 8rHd Lw4G yT6c Jz9F Bn5K Pq1V Rf3M Ud8S"
    override suspend fun myUserId(): String? = null
    override suspend fun restoreBackup(recoveryKey: String) = Unit
    override suspend fun startFresh() = Unit

    // Demo verification plays the whole flow locally so it can be shown and screenshotted.
    private val state = MutableStateFlow<VerificationState>(VerificationState.Idle)
    private val verified = mutableSetOf<String>()
    private var current: Match? = null
    override val verification: StateFlow<VerificationState> = state

    override suspend fun isVerified(match: Match) = match.id in verified

    override suspend fun startVerification(match: Match) {
        current = match
        val name = match.profile.displayName
        state.value = VerificationState.Requesting(name)
        delay(1200)
        state.value = VerificationState.Starting(name)
        delay(600)
        state.value = VerificationState.Compare(name, DemoVerificationEmoji)
    }

    override suspend fun acceptVerification() = Unit

    override suspend fun answerEmoji(match: Boolean) {
        val m = current ?: return
        val name = m.profile.displayName
        if (!match) {
            state.value = VerificationState.Cancelled(name, mismatch = true)
            return
        }
        state.value = VerificationState.WaitingForThem(name)
        delay(900)
        verified += m.id
        state.value = VerificationState.Verified(name)
    }

    override suspend fun cancelVerification() { state.value = VerificationState.Idle }
    override fun dismissVerification() { state.value = VerificationState.Idle }
}

class MatrixChatService(
    private val context: Context,
    private val api: ApiClient,
    private val store: SessionStore,
    /** Whether the phone is online (see Connectivity); sync restarts when it comes back. */
    private val online: StateFlow<Boolean>,
) : ChatService {
    private val lock = Mutex()
    private var client: Client? = null
    private var sync: SyncService? = null
    private val timelines = ConcurrentHashMap<String, Timeline>()
    private val earlier = MutableStateFlow<Set<String>>(emptySet())
    override val hasEarlier: StateFlow<Set<String>> = earlier
    /** How many messages each open chat shows, without the ones that were taken back. */
    private val shownIn = ConcurrentHashMap<String, Int>()
    /** One page of an old chat at a time. */
    private val paging = Mutex()
    /** Room ids found or created this run, by match id ([Match.roomId] stays null in screens' copies). */
    private val roomIds = ConcurrentHashMap<String, String>()
    /** Messages held because the match's security key changed, by match id, resent by [trustNewIdentity]. */
    private val heldSends = ConcurrentHashMap<String, List<EventOrTransactionId>>()
    /** Written while this phone wasn't signed by its account. The first of them holds back everything after it. */
    private val parkedSends = ConcurrentHashMap<String, List<EventOrTransactionId>>()
    /** Each is tried again once, so one that keeps failing doesn't go round in circles. */
    private val parkedTried: MutableSet<EventOrTransactionId> = ConcurrentHashMap.newKeySet()
    @Volatile private var phoneSigned = false
    private val keyChangedIds = MutableStateFlow<Set<String>>(emptySet())
    override val keyChanged: StateFlow<Set<String>> = keyChangedIds
    /** Open chats whose match's security key has been checked. Nothing is sent before that. */
    private val identityChecked = MutableStateFlow<Set<String>>(emptySet())
    /** Matches whose key isn't the one this phone remembers (see [ChatPins]): the SDK doesn't know that, so it can't take the warning back. */
    private val otherKeys: MutableSet<String> = ConcurrentHashMap.newKeySet()

    /**
     * A chat opened since the app started. It stays watched after it's closed, since messages may
     * still be waiting to go out. Sending is off in every room until its members and the match's
     * security key were checked, and goes off again when someone else turns up, the key changes or
     * the connection drops (see [caughtUp]).
     */
    private class WatchedChat(val match: Match, val room: Room, val info: TaskHandle, val key: Job)
    private val watched = ConcurrentHashMap<String, WatchedChat>()
    /** See [ChatPins]. Loaded when first needed. */
    @Volatile private var pins: ChatPins? = null
    private val pinLock = Mutex()
    /** Messages that failed to send, by message id, so they can be retried. */
    /** My messages in the open chats, by match: how the SDK knows each one, to take it back. */
    private val ownSends = ConcurrentHashMap<String, Map<String, EventOrTransactionId>>()
    private val failedSends = ConcurrentHashMap<String, EventOrTransactionId>()
    private val http = OkHttpClient()

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    // ---- Asking the API for chat credentials ----
    // Every request counts against a small hourly limit, so a phone whose chats live on another
    // phone remembers that and asks nothing more until the user taps "Move here".
    @Volatile private var chatsElsewhere = false

    /** This phone's chat device once the server ended its session: the chats were moved to another phone. */
    private val endedDevice = MutableStateFlow<String?>(null)
    private var delegateHandle: TaskHandle? = null
    @Volatile private var rateLimitedUntil = 0L
    @Volatile private var signedInMatrixUser: String? = null

    // ---- Keeping sync alive ----
    private var syncStateHandle: TaskHandle? = null
    private var roomListHandle: TaskHandle? = null
    /**
     * Sync has answered since the connection was last lost, so the member lists on this phone are
     * current. Until then someone could have been added without this phone knowing, and a waiting
     * message could go out just as it finds out.
     */
    private val caughtUp = MutableStateFlow(false)
    /** Goes up each time the connection is lost or sync catches up: a check from before that no longer counts. */
    private val syncEpoch = AtomicInteger()
    /** Guards changes to [caughtUp], [syncEpoch] and [resumeJob], which belong together. */
    private val syncLock = Any()
    /** How often someone else was seen in a match's chat. A check from before the last time no longer counts. */
    private val strangersSeen = ConcurrentHashMap<String, Int>()
    private var sendQueueHandle: TaskHandle? = null
    private var restartJob: Job? = null
    private var resumeJob: Job? = null
    private var backupJob: Job? = null
    private var signJob: Job? = null
    private val freshLock = Any()
    @Volatile private var freshJob: Deferred<Unit>? = null
    @Volatile private var restartDelayMs = RESTART_MIN_MS

    init {
        // When the connection comes back, restart sync (it may have given up) and resend queued messages.
        scope.launch {
            var wasOnline = online.value
            online.collect { now ->
                if (now != wasOnline) lostTouch()
                if (now && !wasOnline) {
                    restartDelayMs = RESTART_MIN_MS
                    scheduleSyncRestart()
                }
                wasOnline = now
            }
        }
    }

    private fun watchSync(c: Client, service: SyncService) {
        syncStateHandle?.cancel()
        syncStateHandle = service.state(object : SyncServiceStateObserver {
            override fun onUpdate(state: SyncServiceState) {
                when (state) {
                    SyncServiceState.RUNNING -> restartDelayMs = RESTART_MIN_MS
                    SyncServiceState.ERROR, SyncServiceState.OFFLINE -> scheduleSyncRestart()
                    else -> Unit
                }
            }
        })
        roomListHandle?.cancel()
        roomListHandle = service.roomListService().state(object : RoomListServiceStateListener {
            override fun onUpdate(state: RoomListServiceState) {
                when (state) {
                    // Each of these is set once an answer from the server has been taken in.
                    RoomListServiceState.SETTING_UP, RoomListServiceState.RECOVERING, RoomListServiceState.RUNNING ->
                        synchronized(syncLock) {
                            // While signed out, a last answer still coming in changes nothing.
                            if (!caughtUp.value && !paused) {
                                syncEpoch.incrementAndGet()
                                caughtUp.value = true
                                resumeJob?.cancel()
                                resumeJob = scope.launch { resumeSending() }
                            }
                        }
                    else -> lostTouch()
                }
            }
        })
        // A send that fails (e.g. offline) pauses that room's queue; it's switched back on with the sync restart.
        sendQueueHandle?.cancel()
        sendQueueHandle = c.subscribeToSendQueueStatus(object : SendQueueRoomErrorListener {
            override fun onError(roomId: String, error: ClientException) = scheduleSyncRestart()
        })
    }

    /** Nothing more goes out until sync has answered again. New messages wait on this phone. */
    private fun lostTouch() {
        synchronized(syncLock) {
            caughtUp.value = false
            syncEpoch.incrementAndGet()
            resumeJob?.cancel()
            resumeJob = null
        }
        watched.values.forEach { stopSending(it.room) }
    }

    /** Restarts sync once the phone is online, backing off while it keeps failing. */
    private fun scheduleSyncRestart() {
        if (restartJob?.isActive == true) return
        restartJob = scope.launch {
            online.first { it }
            delay(restartDelayMs)
            restartDelayMs = (restartDelayMs * 2).coerceAtMost(RESTART_MAX_MS)
            lock.withLock {
                val s = sync ?: return@withLock
                if (paused) return@withLock
                lostTouch()
                runCatching { s.stop() }
                runCatching { s.start() }
            }
        }
    }

    /** Switches sending back on in the chats opened since the app started, each after the usual checks. */
    private suspend fun resumeSending() {
        repeat(3) {
            var again = false
            watched.values.forEach { chat ->
                try {
                    val since = checkMark(chat.match)
                    checkRoom(chat.room, chat.match)
                    allowSending(chat.room, chat.match, since)
                } catch (e: Exception) {
                    if (e is kotlinx.coroutines.CancellationException) throw e
                    // Anything but a clear "no" may just be the connection.
                    if (e !is UntrustedChatException && e !is ChatEndedException) again = true
                }
            }
            if (!again) return
            delay(5000)
        }
    }

    /** Taken before a [checkRoom], so [allowSending] can tell whether anything happened since. */
    private fun checkMark(match: Match): Pair<Int, Int> = syncEpoch.get() to (strangersSeen[match.id] ?: 0)

    /** Someone else is in the chat: sending goes off, and checks still under way can't switch it back on. */
    private fun strangerSeen(room: Room, match: Match) {
        strangersSeen.merge(match.id, 1, Int::plus)
        stopSending(room)
    }

    /**
     * Call only after [checkRoom], with the [checkMark] from before it. Does nothing until sync has
     * caught up ([resumeSending] follows then) and the match's key was checked, or while a new key
     * isn't accepted.
     */
    private fun allowSending(room: Room, match: Match, since: Pair<Int, Int>) {
        fun fine() = caughtUp.value && checkMark(match) == since &&
            match.id in identityChecked.value && match.id !in keyChangedIds.value
        if (!fine()) return
        room.enableSendQueue(true)
        // Something changed just now, after it was already switched off for that: off again.
        if (!fine()) stopSending(room)
    }

    /** Messages still waiting to go out stay on this phone. */
    private fun stopSending(room: Room) {
        runCatching { room.enableSendQueue(false) }
    }

    private suspend fun chatPins(me: String): ChatPins =
        pins?.takeIf { it.owner == me } ?: (store.chatPins()?.takeIf { it.owner == me } ?: ChatPins(me)).also { pins = it }

    private suspend fun rememberChat(match: Match, roomId: String, me: String) = pinLock.withLock {
        val old = chatPins(me)
        val new = old.remember(match, roomId)
        if (new != old) {
            store.setChatPins(new)
            pins = new
        }
    }

    private suspend fun rememberKey(match: Match, key: String, me: String) = pinLock.withLock {
        val old = chatPins(me)
        val new = old.rememberKey(match, key)
        if (new != old) {
            store.setChatPins(new)
            pins = new
        }
    }

    /**
     * Compares the match's security key with the one this phone remembers. The SDK does that too, but it
     * starts anew when chats are moved here: a key swapped at that moment would pass as the first one.
     * False when there's no answer yet; nothing is sent then.
     */
    private suspend fun compareKey(match: Match): Boolean {
        val c = client ?: return false
        val me = c.userId()
        val known = chatPins(me).chats[match.id]?.key
        val identity = try {
            c.encryption().userIdentity(match.matrixUserId, known != null)
        } catch (e: Exception) {
            if (e is kotlinx.coroutines.CancellationException) throw e
            return known == null
        }
        val key = identity?.masterKey() ?: return known == null
        when {
            key == known -> Unit
            // Checked with the emoji: that's better than any memory.
            identity.isVerified() -> {
                otherKeys -= match.id
                rememberKey(match, key, me)
            }
            known != null -> {
                otherKeys += match.id
                keyChangedIds.update { it + match.id }
                watched[match.id]?.let { stopSending(it.room) }
            }
            // The first one. Not while the SDK says it changed: that one isn't accepted yet.
            match.id !in keyChangedIds.value -> rememberKey(match, key, me)
        }
        return true
    }

    /** Their key changed and isn't accepted yet. With none remembered, it would pass as the first one after a move. */
    private suspend fun noteKeyChange(match: Match) {
        val me = client?.userId() ?: return
        if (chatPins(me).chats[match.id]?.key == null) rememberKey(match, UNACCEPTED_KEY, me)
    }

    /** For a chat from before keys were remembered that hasn't been opened since: remembers its key now, not only when it's opened. */
    private suspend fun learnKey(c: Client, match: Match) {
        if (match.id !in haveChat || watched.containsKey(match.id)) return
        val all = chatPins(c.userId())
        val pin = all.chats[match.id] ?: return
        if (pin.key != null || !all.allow(match, pin.roomId)) return
        val room = c.getRoom(pin.roomId) ?: return
        val changed = MutableStateFlow(false)
        // As in watchKey: a key that isn't accepted is reported right after subscribing.
        val handle = room.subscribeToIdentityStatusChanges(object : IdentityStatusChangeListener {
            override fun call(identityStatusChange: List<IdentityStatusChange>) {
                val change = identityStatusChange.lastOrNull { it.userId == match.matrixUserId } ?: return
                changed.value = change.changedTo == IdentityState.PIN_VIOLATION || change.changedTo == IdentityState.VERIFICATION_VIOLATION
            }
        })
        try {
            delay(500)
            if (client !== c) return
            if (changed.value) noteKeyChange(match) else compareKey(match)
        } finally {
            handle.cancel()
        }
    }

    /** Starts watching an open chat's members and security key, once (see [WatchedChat]). */
    private fun watch(room: Room, match: Match) {
        watched.computeIfAbsent(match.id) {
            val info = room.subscribeToRoomInfoUpdates(object : RoomInfoListener {
                override fun call(roomInfo: RoomInfo) {
                    // The counts are the server's word; the member list is what messages are encrypted for.
                    if (roomInfo.joinedMembersCount + roomInfo.invitedMembersCount > 2uL) strangerSeen(room, match)
                    else scope.launch { if (hasStranger(room, match)) strangerSeen(room, match) }
                }
            })
            WatchedChat(match, room, info, scope.launch { watchKey(room, match) })
        }
    }

    /**
     * The SDK pins the match's first security key. A different one later (a new phone without the
     * recovery key, or someone else's) is a pin violation: the composer holds until the user checks
     * with them. If the key is already a different one, the first update says so right after
     * subscribing (there's no update when all is well), and only then may anything be sent. Tried
     * again if it can't start (it may need the member list, so a connection).
     */
    private suspend fun watchKey(room: Room, match: Match) {
        val listener = object : IdentityStatusChangeListener {
            override fun call(identityStatusChange: List<IdentityStatusChange>) {
                val change = identityStatusChange.lastOrNull { it.userId == match.matrixUserId } ?: return
                val changed = change.changedTo == IdentityState.PIN_VIOLATION ||
                    change.changedTo == IdentityState.VERIFICATION_VIOLATION
                // Checked with the emoji just now: this key is the one to remember.
                if (change.changedTo == IdentityState.VERIFIED) {
                    otherKeys -= match.id
                    scope.launch { compareKey(match) }
                }
                if (changed) scope.launch { noteKeyChange(match) }
                // Noted first, so sending can't be switched back on in between.
                keyChangedIds.update { if (changed || match.id in otherKeys) it + match.id else it - match.id }
                if (changed) stopSending(room)
            }
        }
        var handle: TaskHandle? = null
        try {
            while (handle == null) {
                handle = runCatching { room.subscribeToIdentityStatusChanges(listener) }.getOrNull()
                if (handle == null) delay(5000)
            }
            delay(500)
            while (!compareKey(match)) delay(5000)
            identityChecked.update { it + match.id }
            // Messages left from before the app was last closed go out now, if the chat is still fine.
            try {
                val since = checkMark(match)
                checkRoom(room, match, fromServer = false)
                allowSending(room, match, since)
            } catch (e: Exception) {
                if (e is kotlinx.coroutines.CancellationException) throw e
            }
            awaitCancellation()
        } finally {
            handle?.cancel()
        }
    }

    // ---- Emoji verification ----
    private val verificationState = MutableStateFlow<VerificationState>(VerificationState.Idle)
    override val verification: StateFlow<VerificationState> = verificationState
    private var verifier: SessionVerificationController? = null
    private var verifyingName = ""
    private var weStarted = false
    private var saidMismatch = false
    private val requestLimit = VerificationRequestLimit()

    // ---- Chat backup ----
    private val backupState = MutableStateFlow<BackupStatus>(BackupStatus.Off)
    override val backup: StateFlow<BackupStatus> = backupState
    private val keyToSave = MutableStateFlow<String?>(null)
    override val recoveryKeyToSave: StateFlow<String?> = keyToSave
    override fun recoveryKeySaveHandled() {
        keyToSave.value = null
        scope.launch { store.setRecoveryKeyUnsaved(false) }
    }
    /** "Later" holds until the app is started again, or for a day when it stays open. */
    @Volatile private var keyLaterUntil = 0L
    override fun recoveryKeyLater() {
        keyLaterUntil = System.currentTimeMillis() + KEY_LATER_MS
        keyToSave.value = null
    }
    override suspend fun phoneIsSigned(): Boolean =
        client?.encryption()?.verificationState() == DeviceVerificationState.VERIFIED

    // Without a running backup, only a key known to be this account's (see forgetOtherAccount).
    override suspend fun recoveryKey(): String? =
        store.recoveryKey()?.takeIf { !store.recoveryKeyUseless() }?.takeIf { backupState.value == BackupStatus.On || store.recoveryKeyOwner() != null }
    // The key's owner while chat is being moved here: the session is gone then.
    override suspend fun myUserId(): String? = store.matrixSession()?.userId ?: store.recoveryKeyOwner()

    private val verificationDelegate = object : SessionVerificationControllerDelegate {
        override fun didReceiveVerificationRequest(details: SessionVerificationRequestDetails) {
            val sender = details.senderProfile.userId
            scope.launch {
                // A request never replaces one that's already on screen (the emoji would then show
                // under the wrong name), and nobody can keep reopening the card over the whole app.
                // Counted before the lookup, so strangers can't make this phone ask the API over and over.
                if (verificationState.value != VerificationState.Idle || !requestLimit.take(sender)) return@launch
                // A request from my own account means a new sign-in wants this phone to vouch for it.
                // That's how someone who got into the email account would get the chat keys, so it
                // gets its own warning instead of looking like a match.
                val ownDevice = sender == runCatching { client?.userId() }.getOrNull()
                // Only matches may ask. Anyone else (or a failed lookup) is ignored: the request
                // isn't acknowledged, so it never becomes the current verification.
                // Chat accounts are all called "Vindhu member"; show the name from the match instead.
                val name = if (ownDevice) "your other phone" else {
                    runCatching {
                        val mine = chatPins(client!!.userId())
                        api.matches().firstOrNull { it.matrixUserId == sender && mine.allow(it, null) }?.profile?.displayName
                    }.getOrNull()
                        ?: return@launch
                }
                synchronized(requestLimit) {
                    // Checked again: another one may have started during the lookup.
                    val incoming = VerificationState.Incoming(sender, name, details.flowId, ownDevice)
                    if (!verificationState.compareAndSet(VerificationState.Idle, incoming)) return@launch
                    weStarted = false
                    saidMismatch = false
                    verifyingName = name
                }
            }
        }

        override fun didAcceptVerificationRequest() {
            verificationState.value = VerificationState.Starting(verifyingName)
            // The side that asked starts the emoji exchange once the other side accepts.
            if (weStarted) scope.launch { runCatching { verifier?.startSasVerification() }.onFailure { failVerification() } }
        }

        override fun didStartSasVerification() {
            verificationState.value = VerificationState.Starting(verifyingName)
        }

        override fun didReceiveVerificationData(data: SessionVerificationData) {
            val emoji = when (data) {
                is SessionVerificationData.Emojis -> data.emojis.map { VerificationEmoji(it.symbol(), it.description()) }
                is SessionVerificationData.Decimals -> data.values.map { VerificationEmoji(it.toString(), "") }
            }
            verificationState.value = VerificationState.Compare(verifyingName, emoji)
        }

        override fun didFail() = failVerification()

        override fun didCancel() {
            // Already closed here, by whoever cancelled: nothing to tell them.
            if (verificationState.value == VerificationState.Idle) return
            verificationState.value = VerificationState.Cancelled(verifyingName, mismatch = saidMismatch)
        }

        override fun didFinish() {
            verificationState.value = VerificationState.Verified(verifyingName)
        }
    }

    private fun failVerification() {
        verificationState.value = VerificationState.Failed(verifyingName)
    }

    private suspend fun verifier(provision: Boolean = true): SessionVerificationController =
        verifier ?: client(provision).getSessionVerificationController().also {
            it.setDelegate(verificationDelegate)
            verifier = it
        }

    // Neither check sets chat up: without a chat account on this phone they answer from what's known.
    override suspend fun isVerified(match: Match): Boolean {
        val c = existingClient() ?: return false
        if (!chatPins(c.userId()).allow(match, null)) return false
        return runCatching { c.encryption().userIdentity(match.matrixUserId, true)?.isVerified() ?: false }.getOrDefault(false)
    }

    // A cross-signing identity is created the first time someone opens chat.
    override suspend fun matchHasChat(match: Match): Boolean? {
        val c = existingClient() ?: return null
        val has = runCatching { c.encryption().userIdentity(match.matrixUserId, true) != null }.getOrNull()
        if (has != null && client === c) theyHaveChat(match, has)
        return has
    }

    private fun theyHaveChat(match: Match, has: Boolean) {
        if (has) haveChat += match.id
        waitingIds.update { if (has) it - match.id else it + match.id }
    }

    // ---- Between opening chats ----
    private val waitingIds = MutableStateFlow<Set<String>>(emptySet())
    override val waiting: StateFlow<Set<String>> = waitingIds
    private val unreadIds = MutableStateFlow<Set<String>>(emptySet())
    override val unread: StateFlow<Set<String>> = unreadIds
    override val drafts: MutableMap<String, String> = ConcurrentHashMap()
    override val replies: MutableMap<String, String> = ConcurrentHashMap()
    override val unsent = MutableStateFlow<Map<String, Unsent>>(emptyMap())
    private val prepareLock = Mutex()
    /** No new setup in the background before this: the user's own tap must still get through the hourly limit. */
    @Volatile private var nextSetupAt = 0L
    /** Matches known to have chat, by match id: that doesn't change back, so it's asked once. */
    private val haveChat: MutableSet<String> = ConcurrentHashMap.newKeySet()
    private val messageWatches = ConcurrentHashMap<String, TaskHandle>()
    private val seenLock = Mutex()
    private var seen: Map<String, Long>? = null

    // Off the screen's thread: opening the chat store and reading keys can take a while on a slow phone.
    override suspend fun prepare(matches: List<Match>) = withContext(Dispatchers.IO) { prepareNow(matches) }

    private suspend fun prepareNow(matches: List<Match>) {
        prepareLock.withLock {
            val ids = matches.map { it.id }.toSet()
            waitingIds.update { it intersect ids }
            unreadIds.update { it intersect ids }
            messageWatches.keys.filter { it !in ids }.forEach { messageWatches.remove(it)?.cancel() }
            if (matches.isEmpty()) return
            val c = clientInBackground() ?: return
            finishClaim()
            if (keyToSave.value == null && backupState.value == BackupStatus.On &&
                keyLaterUntil in 1..System.currentTimeMillis() && store.recoveryKeyUnsaved()
            ) {
                keyToSave.value = store.recoveryKey()
            }
            for (match in matches) {
                try {
                    if (match.id !in haveChat) matchHasChat(match)
                    watchForMessages(c, match)
                    learnKey(c, match)
                } catch (e: Exception) {
                    // Tried again in a minute; opening the chat shows what's wrong.
                    if (e is kotlinx.coroutines.CancellationException) throw e
                }
            }
        }
    }

    /** The chat client, set up first if this account has never used chat. Null if that's not possible now. */
    private suspend fun clientInBackground(): Client? {
        existingClient()?.let { return it }
        // Set up already, but it couldn't be opened just now.
        if (store.matrixSession() != null) return null
        if (chatsElsewhere || !online.value || System.currentTimeMillis() < nextSetupAt) return null
        nextSetupAt = System.currentTimeMillis() + SETUP_RETRY_MS
        return try {
            client()
        } catch (e: Exception) {
            if (e is kotlinx.coroutines.CancellationException) throw e
            null
        }
    }

    /** Joins the match's chat if they started one (after the same checks as opening it) and looks out for new messages. */
    private suspend fun watchForMessages(c: Client, match: Match) {
        if (messageWatches.containsKey(match.id)) return
        // Never creates a chat: only one that's known already.
        val roomId = match.roomId ?: roomIds[match.id] ?: chatPins(c.userId()).chats[match.id]?.roomId ?: return
        if (!chatPins(c.userId()).allow(match, roomId)) return
        var room = c.getRoom(roomId) ?: return
        if (room.membership() == Membership.INVITED) {
            room = roomFor(match.copy(roomId = roomId))
        }
        if (room.membership() != Membership.JOINED) return
        val watched = room
        val handle = watched.subscribeToRoomInfoUpdates(object : RoomInfoListener {
            override fun call(roomInfo: RoomInfo) {
                scope.launch { checkUnread(watched, match) }
            }
        })
        messageWatches.put(match.id, handle)?.cancel()
        // This chat account was removed from the phone just now: don't keep listening to it.
        if (client !== c) {
            if (messageWatches.remove(match.id, handle)) handle.cancel()
            return
        }
        checkUnread(watched, match)
        // A chat joined just now starts with my own joining, after what they already wrote: look further back.
        val newest = watched.latestEvent()
        if (newest !is LatestEventValue.Local && (newest as? LatestEventValue.Remote)?.content?.isShownMessage() != true) {
            scope.launch {
                try {
                    val sent = theirNewestMessage(watched, match)
                    if (sent != null && client === c) noteTheirMessage(match, sent)
                } catch (e: Exception) {
                    // No connection, for example: the next round starts over with this chat.
                    if (messageWatches.remove(match.id, handle)) handle.cancel()
                    if (e is kotlinx.coroutines.CancellationException) throw e
                }
            }
        }
    }

    /** When their newest message in the chat's recent history was sent; null if there is none. */
    private suspend fun theirNewestMessage(room: Room, match: Match): Long? {
        val allowed = setOf(room.ownUserId(), match.matrixUserId)
        val found = CompletableDeferred<Long>()
        val items = mutableListOf<TimelineItem>()
        val timeline = room.timeline()
        val handle = timeline.addListener(object : TimelineListener {
            override fun onUpdate(diff: List<TimelineDiff>) {
                synchronized(items) {
                    diff.forEach { items.apply(it) }
                    items.mapNotNull { it.toMessage(allowed) }.lastOrNull { !it.isOwn }?.let { found.complete(it.timestamp) }
                }
            }
        })
        return try {
            timeline.paginateBackwards(20u)
            withTimeoutOrNull(5000) { found.await() }
        } finally {
            handle.cancel()
        }
    }

    private suspend fun checkUnread(room: Room, match: Match) {
        val latest = runCatching { room.latestEvent() }.getOrNull() ?: return
        if (latest is LatestEventValue.Remote && !latest.content.isShownMessage()) return
        // My own newest message means I've read what came before it. My joining the chat doesn't.
        if (latest is LatestEventValue.Local || latest is LatestEventValue.Remote && latest.isOwn) {
            unreadIds.update { it - match.id }
            return
        }
        if (latest !is LatestEventValue.Remote || latest.sender != match.matrixUserId) return
        noteTheirMessage(match, latest.timestamp.toLong())
    }

    /** Their newest message, sent at [timestamp]: new unless it has been seen. */
    private suspend fun noteTheirMessage(match: Match, timestamp: Long) {
        // They wrote, so they have chat, whatever the last check said.
        theyHaveChat(match, true)
        seenLock.withLock {
            val times = seenTimes()
            val isNew = timestamp > maxOf(times[match.id] ?: 0L, times[ALL_CHATS] ?: 0L)
            unreadIds.update { if (isNew) it + match.id else it - match.id }
        }
    }

    override suspend fun markSeen(match: Match, timestamp: Long) {
        // Also what the chat doesn't show (a message the server could have written), so the dot can't get stuck.
        val room = (roomIds[match.id] ?: match.roomId)?.let { existingClient()?.getRoom(it) }
        val newest = (runCatching { room?.latestEvent() }.getOrNull() as? LatestEventValue.Remote)?.timestamp?.toLong() ?: 0L
        seenLock.withLock {
            val times = seenTimes()
            val at = maxOf(timestamp, newest)
            if (at > (times[match.id] ?: 0L)) {
                val now = times + (match.id to at)
                seen = now
                // If the phone can't save it (storage full), it still counts until the app closes.
                runCatching { store.setChatSeen(now) }
            }
            unreadIds.update { it - match.id }
        }
    }

    /** Call with [seenLock] held. */
    private suspend fun seenTimes(): Map<String, Long> = seen ?: store.chatSeen().orEmpty().also { seen = it }

    /**
     * The first time seen messages are noted on this phone. Chats from before that (an older version
     * of the app, or moved from another phone) count as read up to now. Call with [seenLock] held.
     */
    private suspend fun startSeenTimes(existingChats: Boolean) {
        if (store.chatSeen() != null) return
        val start = seenTimes() + if (existingChats) mapOf(ALL_CHATS to System.currentTimeMillis()) else emptyMap()
        seen = start
        runCatching { store.setChatSeen(start) }
    }

    /** The chat client if chat is already set up on this phone; never asks the API for credentials. */
    private suspend fun existingClient(): Client? = try {
        client(provision = false)
    } catch (e: kotlinx.coroutines.CancellationException) {
        throw e
    } catch (e: Exception) {
        null
    }

    override suspend fun startVerification(match: Match) {
        synchronized(requestLimit) {
            weStarted = true
            saidMismatch = false
            verifyingName = match.profile.displayName
            verificationState.value = VerificationState.Requesting(verifyingName)
        }
        try {
            if (!chatPins(client().userId()).allow(match, null)) throw UntrustedChatException()
            verifier().requestUserVerification(match.matrixUserId)
        } catch (e: Exception) {
            failVerification()
        }
    }

    override suspend fun acceptVerification() {
        val incoming = verificationState.value as? VerificationState.Incoming ?: return
        if (incoming.ownDevice) return
        verificationState.value = VerificationState.Starting(incoming.name)
        try {
            verifier().acknowledgeVerificationRequest(incoming.userId, incoming.flowId)
            verifier().acceptVerificationRequest()
        } catch (e: Exception) {
            failVerification()
        }
    }

    override suspend fun answerEmoji(match: Boolean) {
        try {
            if (match) {
                verificationState.value = VerificationState.WaitingForThem(verifyingName)
                verifier().approveVerification()
            } else {
                saidMismatch = true
                verificationState.value = VerificationState.Cancelled(verifyingName, mismatch = true)
                verifier().declineVerification()
            }
        } catch (e: Exception) {
            if (match) failVerification()
        }
    }

    override suspend fun cancelVerification() {
        (verificationState.value as? VerificationState.Incoming)?.let { requestLimit.declined(it.userId) }
        verificationState.value = VerificationState.Idle
        runCatching { verifier().cancelVerification() }
    }

    override fun dismissVerification() {
        verificationState.value = VerificationState.Idle
    }

    /**
     * The chat server must be Vindhu's own (same host as the API, over HTTPS). Otherwise a tampered
     * API response or stored session could send the chat password and keys somewhere else.
     */
    private fun checkHomeserver(url: String) {
        val hs = url.toHttpUrlOrNull()
        val api = BuildConfig.API_URL.toHttpUrlOrNull()
        // Same host and port as the API (port: implied 443 counts), over HTTPS.
        val ok = hs != null && api != null && hs.host == api.host &&
            ((hs.scheme == "https" && hs.port == api.port) || (BuildConfig.DEBUG && hs.host in setOf("10.0.2.2", "localhost")))
        if (!ok) throw WrongChatServerException()
    }

    // Set when the API session expired: sync stops, but the chat account stays on this phone.
    @Volatile private var paused = false

    /**
     * The chat client, restored from this phone's saved session or, with [provision], set up with
     * one-time credentials from the API. Moving the chat account here is [moveChatsToThisPhone].
     * Only while signed in: a check still running at sign-out must not start sync again.
     */
    private suspend fun client(provision: Boolean = true): Client = lock.withLock {
        // Once begun, a setup is finished even if whoever asked for it is gone (the phone was locked, or
        // the chat closed): stopped between telling the API and saving the session, this phone would
        // be locked out of its own chats.
        withContext(NonCancellable) { openClient(provision) }
    }

    /** One-time credentials for the chat account. [reset] signs every other phone out of it. */
    private suspend fun credentials(reset: Boolean, token: String): MatrixCredentials = try {
        api.matrixCredentials(reset, token)
    } catch (e: ApiException) {
        throw when {
            e.code == "chat_already_set_up" -> {
                chatsElsewhere = true
                ChatsOnAnotherPhoneException()
            }
            e.code == "fresh_sign_in_required" -> FreshSignInRequiredException()
            e.status == 429 -> {
                rateLimitedUntil = System.currentTimeMillis() + RATE_LIMIT_PAUSE_MS
                ChatRateLimitedException()
            }
            else -> e
        }
    }

    /** Credentials that move the chat account here, and the sign-in ([token]) they were given to. */
    private class MovedChats(val credentials: MatrixCredentials, val token: String)

    /** Call with [lock] held. */
    private suspend fun openClient(provision: Boolean, moved: MovedChats? = null): Client {
        // One sign-in from start to end: signing out meanwhile must not leave the setup half done.
        val token = store.apiToken() ?: throw SignedOutException()
        // Someone else signed in since: these aren't their chats.
        if (moved != null && moved.token != token) throw SignedOutException()
        // Nothing is removed from this phone until the user taps "Move here".
        if (endedDevice.value != null && endedDevice.value == store.matrixSession()?.deviceId) throw ChatsOnAnotherPhoneException()
        client?.let {
            if (paused) {
                paused = false
                sync?.start()
            }
            return it
        }
        val dataDir = File(context.filesDir, "matrix").apply { mkdirs() }
        val cacheDir = File(context.cacheDir, "matrix").apply { mkdirs() }
        val passphrase = store.matrixStorePassphrase()

        fun builder(homeserver: String) = ClientBuilder()
            .homeserverUrl(homeserver)
            // See SystemCertificates: the SDK's own verifier can't start on Android.
            .addRootCertificates(SystemCertificates.der)
            .disableBuiltInRootCertificates()
            .sqliteStore(SqliteStoreBuilder(dataDir.path, cacheDir.path).passphrase(passphrase))
            .slidingSyncVersionBuilder(SlidingSyncVersionBuilder.NATIVE)
            .autoEnableCrossSigning(true)
            // Message keys only go to devices their owner has cross-signed, so a device added
            // behind someone's back (e.g. through a server-side password reset) gets nothing,
            // and a changed identity stops sending until the user accepts it.
            .roomKeyRecipientStrategy(CollectStrategy.IDENTITY_BASED_STRATEGY)

        val saved = store.matrixSession()
        val c = if (saved != null) {
            checkHomeserver(saved.homeserverUrl)
            builder(saved.homeserverUrl).build().also {
                it.restoreSession(
                    Session(
                        accessToken = saved.accessToken,
                        refreshToken = saved.refreshToken,
                        userId = saved.userId,
                        deviceId = saved.deviceId,
                        homeserverUrl = saved.homeserverUrl,
                        oauthData = null,
                        slidingSyncVersion = SlidingSyncVersion.NATIVE,
                    ),
                )
                // The first time seen messages are noted: what's in these chats already isn't new.
                seenLock.withLock { startSeenTimes(existingChats = true) }
            }
        } else {
            if (!provision) throw NoChatYetException()
            // Known already: don't spend another request on the same answer.
            if (chatsElsewhere && moved == null) throw ChatsOnAnotherPhoneException()
            if (moved == null && System.currentTimeMillis() < rateLimitedUntil) throw ChatRateLimitedException()
            val creds = moved?.credentials ?: credentials(reset = false, token)
            checkHomeserver(creds.homeserverUrl)
            // Files left by a setup that failed half way would make this new device's login fail.
            deleteChatStore()
            dataDir.mkdirs()
            cacheDir.mkdirs()
            builder(creds.homeserverUrl).build().also {
                it.login(creds.username, creds.password, "Vindhu", null)
                val s = it.session()
                // Replace the API's one-time password with one only this phone knows, before
                // keeping the session. If that fails, sign out so the next attempt starts clean.
                val devicePassword = randomPassword()
                try {
                    checkHomeserver(s.homeserverUrl)
                    changePassword(s.homeserverUrl, s.accessToken, s.userId, creds.password, devicePassword)
                    store.setMatrixDevicePassword(devicePassword)
                    // Kept before telling the API: if its answer gets lost, chat still works here and the API is told again.
                    store.setClaimPending(true)
                    // Without a key there's nothing left that this could be about.
                    if (store.recoveryKey() == null) store.setRecoveryKeyUseless(false)
                    store.setMatrixSession(StoredMatrixSession(s.accessToken, s.refreshToken, s.userId, s.deviceId, s.homeserverUrl))
                    try {
                        api.matrixClaimed(token)
                        store.setClaimPending(false)
                    } catch (e: Exception) {
                        if (!e.isConnectionProblem) throw e
                    }
                } catch (e: Exception) {
                    runCatching { store.setMatrixSession(null); store.setClaimPending(false) }
                    runCatching { it.logout() }
                    throw e
                }
                chatsElsewhere = false
                seenLock.withLock { startSeenTimes(existingChats = false) }
            }
        }
        val device = c.deviceId()
        delegateHandle?.cancel()
        delegateHandle = c.setDelegate(object : ClientDelegate {
            override fun didReceiveAuthError(isSoftLogout: Boolean) {
                scope.launch { if (store.matrixSession()?.deviceId == device) endedDevice.value = device }
            }

            override fun onBackgroundTaskErrorReport(taskName: String, error: BackgroundTaskFailureReason) = Unit
        })
        // Offline mode: when requests fail for lack of a connection, sync waits for the server to come
        // back instead of stopping. watchSync restarts it as well if it still ends up stuck.
        val service = c.syncService().withOfflineMode().finish()
        // Before anything can go out: sending is only switched on per room, once it's checked (see WatchedChat).
        c.enableAllSendQueues(false)
        watchSync(c, service)
        service.start()
        client = c
        sync = service
        // Listen for verification requests from matches as soon as chat is running.
        scope.launch { runCatching { verifier(provision = false) } }
        backupJob = scope.launch { ensureBackup(c.encryption(), c.userId()) }
        return c
    }

    /** Tells the API again that chat is set up here, if its answer was lost the first time. */
    private suspend fun finishClaim() {
        if (!store.claimPending()) return
        val token = store.apiToken() ?: return
        try {
            api.matrixClaimed(token)
        } catch (e: Exception) {
            if (e is kotlinx.coroutines.CancellationException) throw e
            // Any other answer is final: another sign-in has set up chat since, or it was recorded already.
            if (e.isConnectionProblem) return
        }
        store.setClaimPending(false)
    }

    /** Turns the backup on for a new account, or unlocks it on a phone that joined an existing one. */
    private suspend fun ensureBackup(enc: Encryption, owner: String, attempt: Int = 0) {
        runCatching { enc.waitForE2eeInitializationTasks() }
        when (enc.recoveryState()) {
            RecoveryState.ENABLED -> {
                // Starting over was cut short: the backup on the server is still the old one, or its key is unknown.
                if (store.recoveryKeyUseless()) return replaceRecoveryKey(enc, owner)
                // The app was closed before the user saved the key: ask again.
                if (showBackup(BackupStatus.On, owner) && System.currentTimeMillis() >= keyLaterUntil && store.recoveryKeyUnsaved()) {
                    keyToSave.value = store.recoveryKey()
                }
                keepSigned(enc, owner)
            }
            RecoveryState.DISABLED -> createBackup(enc, owner)
            RecoveryState.INCOMPLETE -> {
                // After moving chats, this phone still has the key it saved before.
                val saved = store.recoveryKey()
                val restored = saved != null && restore(enc, saved)
                val signed = enc.verificationState() == DeviceVerificationState.VERIFIED
                // The security keys are here, so only the backup is made again: starting over was cut short, and no
                // key opens what's on the server, or the key was fine but there's no backup behind it any more.
                if (signed && (if (restored) enc.recoveryState() == RecoveryState.INCOMPLETE else store.recoveryKeyUseless())) {
                    return createBackup(enc, owner)
                }
                val status = when {
                    // Signed, so messages can be read, and the key is here: only the backup didn't start.
                    !restored && signed && saved != null -> BACKUP_FAILED
                    !restored -> BackupStatus.NeedsKey
                    keysAreLost(enc) -> BackupStatus.NeedsNewStart
                    else -> BackupStatus.On
                }
                if (!showBackup(status, owner)) return
                when (status) {
                    BackupStatus.NeedsNewStart -> runCatching { store.setRecoveryKeyUseless() }
                    BackupStatus.NeedsKey -> Unit
                    else -> {
                        // It did open the backup: starting over had failed before it changed anything.
                        if (saved != null && enc.recoveryState() == RecoveryState.ENABLED && store.recoveryKeyUseless()) {
                            runCatching { store.setRecoveryKey(saved, owner, unsaved = store.recoveryKeyUnsaved()) }
                        }
                        keepSigned(enc, owner)
                    }
                }
            }
            RecoveryState.UNKNOWN -> if (attempt < 10) {
                delay(2000)
                ensureBackup(enc, owner, attempt + 1)
            }
        }
    }

    /** This phone isn't signed by its own account. Right after setting up, that can take a moment to be known. */
    private suspend fun unsigned(enc: Encryption): Boolean {
        repeat(10) {
            if (enc.verificationState() == DeviceVerificationState.VERIFIED) return false
            delay(500)
        }
        // UNKNOWN isn't an answer: looked at again the next time chat starts.
        return enc.verificationState() == DeviceVerificationState.UNVERIFIED
    }

    /**
     * To ask once the backup is made or restored: the account's security keys weren't in it, and this phone
     * doesn't have them either (see [BackupStatus.NeedsNewStart]).
     */
    private suspend fun keysAreLost(enc: Encryption) = enc.recoveryState() != RecoveryState.ENABLED && unsigned(enc)

    /** With the key saved on this phone. False when it's the wrong one, or there was no answer several times: the error doesn't say which. */
    private suspend fun restore(enc: Encryption, key: String): Boolean {
        for (wait in listOf(2000L, 5000L, 0L)) {
            try {
                enc.recover(key)
                return true
            } catch (e: Exception) {
                if (e is kotlinx.coroutines.CancellationException) throw e
                delay(wait)
            }
        }
        return false
    }

    /** On its own, since it can take a while. Signing out stops it. */
    private suspend fun keepSigned(enc: Encryption, owner: String) = lock.withLock {
        currentCoroutineContext().ensureActive()
        if (client == null || store.matrixSession()?.userId != owner) return@withLock
        signJob?.cancel()
        signJob = scope.launch { signThisPhone(enc, owner) }
    }

    /** With the security keys here: makes the signature again if it never reached the server. */
    private suspend fun signThisPhone(enc: Encryption, owner: String) {
        for (wait in listOf(0L, 10_000L, 30_000L, 60_000L)) {
            delay(wait)
            if (unsigned(enc) && store.recoveryKeyOwner() == owner) {
                // Restoring signs this phone too.
                store.recoveryKey()?.let { runCatching { enc.recover(it) } }
                unsigned(enc)
            }
            if (enc.verificationState() == DeviceVerificationState.VERIFIED) break
        }
        lock.withLock {
            currentCoroutineContext().ensureActive()
            phoneSigned = store.matrixSession()?.userId == owner && enc.verificationState() == DeviceVerificationState.VERIFIED
        }
        parkedSends.keys.forEach(::sendParked)
    }

    /** This phone has the security keys and a backup, but no recovery key that opens them: makes a new one. */
    private suspend fun replaceRecoveryKey(enc: Encryption, owner: String) {
        if (!showBackup(BackupStatus.SettingUp, owner)) return
        try {
            val key = enc.resetRecoveryKey()
            lock.withLock {
                if (store.matrixSession()?.userId != owner) return
                store.setRecoveryKey(key, owner, unsaved = true)
                keyToSave.value = key
                backupState.value = BackupStatus.On
            }
        } catch (e: Exception) {
            if (e is kotlinx.coroutines.CancellationException) throw e
            showBackup(BACKUP_FAILED, owner)
        }
        keepSigned(enc, owner)
    }

    /** Sends what was written in this chat before the phone was signed. Like every message, not before the usual checks. */
    private fun sendParked(matchId: String) {
        if (!phoneSigned) return
        val timeline = timelines[matchId] ?: return
        val again = parkedSends[matchId].orEmpty().filter { parkedTried.add(it) }
        if (again.isEmpty()) return
        scope.launch { again.forEach { id -> runCatching { timeline.retrySend(id, SendTarget.Event) } } }
    }

    /** False, and nothing shown, once [owner] has signed out (the backup may still be busy then). */
    private suspend fun showBackup(status: BackupStatus, owner: String): Boolean = lock.withLock {
        currentCoroutineContext().ensureActive()
        val current = store.matrixSession()?.userId == owner
        if (current) backupState.value = status
        current
    }

    /** [owner] is the chat account being backed up: its key must never end up with another one. */
    private suspend fun createBackup(enc: Encryption, owner: String) {
        if (!showBackup(BackupStatus.SettingUp, owner)) return
        try {
            val wasUseless = store.recoveryKeyUseless()
            val hadKey = store.recoveryKey() != null
            // Until the new key is saved here: if the app is closed first, the next start makes another one (see ensureBackup).
            store.setRecoveryKeyUseless()
            val key = try {
                newBackup(enc)
            } catch (e: RecoveryException.BackupExistsOnServer) {
                // Said before anything is changed.
                store.setRecoveryKeyUseless(wasUseless)
                // From an earlier phone that never got its recovery key: nobody can open it, and this phone hasn't got the security keys.
                if (unsigned(enc)) {
                    showBackup(BackupStatus.NeedsNewStart, owner)
                    return
                }
                if (hadKey && !wasUseless) throw e
                // With a recovery key set up for the account, or an old one still here, the backup may be a good one,
                // made on another phone: its key has to be typed.
                if (hadKey || enc.recoveryState() != RecoveryState.DISABLED) {
                    showBackup(BackupStatus.NeedsKey, owner)
                    keepSigned(enc, owner)
                    return
                }
                if (enc.verificationState() != DeviceVerificationState.VERIFIED) throw e
                // No recovery key exists, so nobody can open this backup. With the security keys here, starting over would
                // only alarm the matches: just the backup is replaced.
                store.setRecoveryKeyUseless()
                deleteServerBackup(owner)
                newBackup(enc)
            }
            // Kept at once: finding out whether the security keys are in the backup can take a few seconds.
            lock.withLock {
                if (store.matrixSession()?.userId != owner) return
                store.setRecoveryKey(key, owner, useless = true)
            }
            val lost = keysAreLost(enc)
            // Not while signing out: that clears all of this, and must not be overtaken.
            lock.withLock {
                if (store.matrixSession()?.userId != owner) return
                // Without the security keys in it this backup is of no use: its key isn't offered for saving.
                store.setRecoveryKey(key, owner, unsaved = !lost, useless = lost)
                if (!lost) keyToSave.value = key
                backupState.value = if (lost) BackupStatus.NeedsNewStart else BackupStatus.On
            }
            if (!lost) keepSigned(enc, owner)
        } catch (e: Exception) {
            if (e is kotlinx.coroutines.CancellationException) throw e
            showBackup(BACKUP_FAILED, owner)
            // Starting over may have signed this phone all the same: what waited for that can go out.
            keepSigned(enc, owner)
        }
    }

    private suspend fun newBackup(enc: Encryption): String = enc.enableRecovery(
        false,
        null,
        object : EnableRecoveryProgressListener {
            override fun onUpdate(status: EnableRecoveryProgress) = Unit
        },
    )

    // In this service's scope: closing the card can't leave a key that worked unsaved.
    override suspend fun restoreBackup(recoveryKey: String) = scope.async { restoreBackupNow(recoveryKey.trim()) }.await()

    private suspend fun restoreBackupNow(key: String) {
        val c = client()
        try {
            c.encryption().recover(key)
        } catch (e: Exception) {
            throw WrongRecoveryKeyException()
        }
        val owner = c.userId()
        val lost = keysAreLost(c.encryption())
        lock.withLock {
            // Someone else may have signed in while the server checked the key.
            if (store.matrixSession()?.userId != owner) return
            store.setRecoveryKey(key, owner, useless = lost)
            backupState.value = if (lost) BackupStatus.NeedsNewStart else BackupStatus.On
        }
        // The key was right, but there's no backup behind it any more.
        if (!lost && c.encryption().recoveryState() == RecoveryState.INCOMPLETE) return createBackup(c.encryption(), owner)
        if (!lost) keepSigned(c.encryption(), owner)
    }

    // In this service's scope: the card asking for the key closes as soon as the new backup starts.
    // Never twice at once: the second would replace the identity again, and the key offered by the first.
    override suspend fun startFresh() {
        val job = synchronized(freshLock) {
            freshJob?.takeIf { it.isActive } ?: scope.async { startFreshNow() }.also { freshJob = it }
        }
        job.await()
    }

    private suspend fun startFreshNow() {
        val c = client()
        val enc = c.encryption()
        val password = store.matrixDevicePassword() ?: throw FriendlyException("Sign out and sign in again, then try again.")
        // From here until there's a new one, no saved key opens the backup (see ensureBackup).
        store.setRecoveryKeyUseless()
        val handle = enc.resetIdentity()
        if (handle != null) {
            // The server asks for the account password before it lets the identity be replaced.
            val session = (handle.authType() as? CrossSigningResetAuthType.Uiaa)?.info?.session ?: ""
            handle.reset(AuthData.Password(AuthDataPasswordDetails(c.userId(), password, session)))
        }
        val owner = c.userId()
        lock.withLock {
            // As above: the key of whoever signed in since then stays.
            if (store.matrixSession()?.userId != owner) return
            store.setRecoveryKey(null, null, useless = true)
        }
        createBackup(enc, owner)
    }

    /**
     * Finds the match's room, creating it (and recording it with the API) the first time, and
     * checks it's still a private, encrypted chat between just the two of us before it's used.
     */
    private suspend fun roomFor(match: Match, membersFromServer: Boolean = true): Room {
        val c = client()
        val me = c.userId()
        if (!chatPins(me).allow(match, match.roomId)) throw UntrustedChatException()
        // The match list on screen may be older than the other person opening the chat: ask the API
        // for the match's chat before creating one (the server refuses a second room once it has one).
        suspend fun recordedRoom(): String? = runCatching { api.matches().firstOrNull { it.id == match.id }?.roomId }.getOrNull()
        val roomId: String = match.roomId ?: roomIds[match.id] ?: chatPins(me).chats[match.id]?.roomId ?: recordedRoom() ?: run {
            val created = try {
                c.createRoom(
                    CreateRoomParameters(
                        name = null,
                        isEncrypted = true,
                        isDirect = true,
                        visibility = RoomVisibility.Private,
                        preset = RoomPreset.TRUSTED_PRIVATE_CHAT,
                        invite = listOf(match.matrixUserId),
                    ),
                )
            } catch (e: Exception) {
                if (e is kotlinx.coroutines.CancellationException) throw e
                // They may have opened it in the meantime.
                return@run recordedRoom() ?: throw e
            }
            val recorded = try {
                api.setMatchRoom(match.id, created) ?: created
            } catch (e: ApiException) {
                // The API refused the room (bad_room), so it must not be used for this match.
                runCatching { c.getRoom(created)?.leave() }
                if (e.code == "bad_room") throw UntrustedChatException()
                throw e
            }
            if (recorded != created) runCatching { c.getRoom(created)?.leave() }
            recorded
        }
        if (!chatPins(me).allow(match, roomId)) throw UntrustedChatException()
        roomIds[match.id] = roomId
        // Only rooms the match invited us to are joined: never join a room by its ID alone.
        repeat(60) {
            val room = c.getRoom(roomId)
            if (room != null) {
                var joinedNow = false
                when (room.membership()) {
                    Membership.INVITED -> {
                        if (room.inviter()?.userId != match.matrixUserId) throw UntrustedChatException()
                        room.join()
                        joinedNow = true
                        // The join shows up with the next sync.
                        repeat(20) { if (room.membership() != Membership.JOINED) delay(500) }
                    }
                    Membership.LEFT, Membership.BANNED -> throw ChatEndedException()
                    else -> Unit
                }
                if (match.id !in chatPins(me).chats) waitForEncryption(room)
                try {
                    checkRoom(room, match, membersFromServer)
                } catch (e: UntrustedChatException) {
                    // Joined just now and it isn't a proper chat (not encrypted, or someone else in it):
                    // don't stay in it.
                    if (joinedNow) runCatching { room.leave() }
                    throw e
                }
                rememberChat(match, roomId, me)
                return room
            }
            delay(500)
        }
        throw FriendlyException("This chat isn't ready yet. Try again in a moment.")
    }

    /**
     * A room this phone just created reads as not encrypted until its settings have loaded, which
     * would make [checkRoom] refuse a good chat. Only waits: the check afterwards decides, and
     * nothing is sent before it.
     */
    private suspend fun waitForEncryption(room: Room) {
        withTimeoutOrNull(5000) {
            while (room.latestEncryptionState() != EncryptionState.ENCRYPTED) delay(100)
        }
    }

    /**
     * The room must be joined, encrypted, and hold exactly me and the match (they may still be invited).
     * [fromServer] fetches the member list first; without it the list kept by sync is used, which
     * works offline (sending queues the message until the connection is back).
     */
    private suspend fun checkRoom(room: Room, match: Match, fromServer: Boolean = true) {
        try {
            requireJustUs(room, match, fromServer)
        } catch (e: FriendlyException) {
            stopSending(room)
            throw e
        }
    }

    private suspend fun requireJustUs(room: Room, match: Match, fromServer: Boolean) {
        when (room.membership()) {
            Membership.JOINED -> Unit
            Membership.LEFT, Membership.BANNED -> throw ChatEndedException()
            else -> throw UntrustedChatException()
        }
        if (room.latestEncryptionState() != EncryptionState.ENCRYPTED) throw UntrustedChatException()
        val (present, gone) = membersOf(room, fromServer)
        val us = setOf(room.ownUserId(), match.matrixUserId)
        // Someone else first: a stranger in the match's place isn't an ended chat. One who left counts
        // too: nobody else can ever be invited, so the server put them there and could do it again.
        if (!us.containsAll(present + gone)) throw UntrustedChatException()
        if (match.matrixUserId in gone) throw ChatEndedException()
        if (present != us) throw UntrustedChatException()
    }

    /** By the member list kept by sync. False if it can't be read (it's checked again before every send). */
    private suspend fun hasStranger(room: Room, match: Match): Boolean {
        val (present, gone) = runCatching { membersOf(room, fromServer = false) }.getOrNull() ?: return false
        return (present + gone - setOf(room.ownUserId(), match.matrixUserId)).isNotEmpty()
    }

    /** Who is in the room (or invited), and everyone else it lists: who left, was banned or only knocked. */
    private suspend fun membersOf(room: Room, fromServer: Boolean): Pair<Set<String>, Set<String>> {
        val present = mutableSetOf<String>()
        val gone = mutableSetOf<String>()
        (if (fromServer) room.members() else room.membersNoSync()).use { members ->
            while (true) {
                val chunk = members.nextChunk(100u)
                if (chunk.isNullOrEmpty()) break
                chunk.forEach {
                    when (it.membership) {
                        is MembershipState.Join, is MembershipState.Invite -> present += it.userId
                        else -> gone += it.userId
                    }
                }
            }
        }
        return present to gone
    }

    /** Loads up to 50 more events of an open chat. False once its start is reached. */
    private suspend fun earlierPage(match: Match, timeline: Timeline): Boolean = paging.withLock {
        val more = !timeline.paginateBackwards(50u)
        // Closed meanwhile: then there's no button either.
        if (timelines[match.id] === timeline) earlier.update { if (more) it + match.id else it - match.id }
        more
    }

    override suspend fun loadEarlier(match: Match) {
        val timeline = timelines[match.id] ?: return
        val before = shownIn[match.id] ?: 0
        // Goes on past what the chat doesn't show, up to a point: asked again, it continues from there.
        repeat(40) {
            if (!earlierPage(match, timeline) || (shownIn[match.id] ?: 0) >= before + 20) return
        }
    }

    override fun messages(match: Match): Flow<List<ChatMessage>> = callbackFlow {
        val room = roomFor(match)
        // The chats were moved away while this one is open: the screen asks whether to move them here.
        launch {
            endedDevice.first { it != null && it == store.matrixSession()?.deviceId }
            close(ChatsOnAnotherPhoneException())
        }
        watch(room, match)
        // Anything sent by someone other than the two of us is dropped, even if they got in.
        val allowed = setOf(room.ownUserId(), match.matrixUserId)
        val timeline = room.timeline()
        timelines[match.id] = timeline
        val items = mutableListOf<TimelineItem>()
        // How many of them the chat shows. Others (stickers, unencrypted photos, unknown kinds) can be sent by
        // a modified app, and mustn't take the place of the messages before them. Nor may ones taken back.
        shownIn[match.id] = 0
        // When several messages came while the app was away, the SDK starts the list over with only the
        // newest: what came before is loaded again.
        val refill = Channel<Unit>(Channel.CONFLATED)
        refill.trySend(Unit)
        val handle = timeline.addListener(object : TimelineListener {
            override fun onUpdate(diff: List<TimelineDiff>) {
                synchronized(items) {
                    diff.forEach { items.apply(it) }
                    if (diff.any { it is TimelineDiff.Clear || it is TimelineDiff.Reset }) refill.trySend(Unit)
                    val held = mutableListOf<EventOrTransactionId>()
                    val own = mutableMapOf<String, EventOrTransactionId>()
                    val parked = mutableListOf<EventOrTransactionId>()
                    val messages = items.mapNotNull { item ->
                        item.toMessage(allowed)?.also { m ->
                            if (m.failed) item.asEvent()?.let { failedSends[m.id] = it.eventOrTransactionId }
                            if (m.isOwn && !m.removed) item.asEvent()?.let { own[m.id] = it.eventOrTransactionId }
                            if (m.identityChanged) item.asEvent()?.let { held += it.eventOrTransactionId }
                            if (m.failed) item.asEvent()?.takeIf { it.waitedForSigning() }?.let { parked += it.eventOrTransactionId }
                        }
                    }
                    shownIn[match.id] = messages.count { !it.removed }
                    trySend(messages)
                    heldSends[match.id] = held
                    ownSends[match.id] = own
                    parkedSends[match.id] = parked
                }
                sendParked(match.id)
            }
        })
        // After an unmatch or block the server removes the room and kicks both of us out. If only
        // the match is gone from the room, the API says whether the match itself has ended.
        val checkingEnd = AtomicBoolean(false)
        val infoHandle = room.subscribeToRoomInfoUpdates(object : RoomInfoListener {
            override fun call(roomInfo: RoomInfo) {
                // The counts are the server's word, so the member list is always looked at too.
                val members = roomInfo.joinedMembersCount + roomInfo.invitedMembersCount
                when {
                    roomInfo.membership == Membership.LEFT || roomInfo.membership == Membership.BANNED -> close(ChatEndedException())
                    // Someone else is in the room (watch() stops the sending).
                    members > 2uL -> close(UntrustedChatException())
                    roomInfo.membership == Membership.JOINED -> launch {
                        if (hasStranger(room, match)) {
                            close(UntrustedChatException())
                        } else if (members < 2uL && checkingEnd.compareAndSet(false, true)) {
                            val gone = runCatching { api.matches().none { it.id == match.id } }.getOrDefault(false)
                            if (gone) close(ChatEndedException())
                            checkingEnd.set(false)
                        }
                    }
                }
            }
        })
        launch {
            for (again in refill) {
                var rounds = 0
                // Always one: it tells whether there are earlier messages, also when the phone already had 50.
                while (rounds < 40 && (rounds == 0 || (shownIn[match.id] ?: 0) < 50)) {
                    try {
                        if (!earlierPage(match, timeline)) break
                        rounds++
                    } catch (e: Exception) {
                        if (e is kotlinx.coroutines.CancellationException) throw e
                        // No connection: tried again while the chat is open.
                        delay(5000)
                    }
                }
            }
        }
        awaitClose {
            handle.cancel()
            infoHandle.cancel()
            timelines.remove(match.id)
            shownIn.remove(match.id)
            earlier.update { it - match.id }
            ownSends.remove(match.id)
        }
    }

    /**
     * The match's timeline for sending. The room is checked again on every send: it may have changed
     * since the chat was opened. The member list kept by sync is used, so a message written offline
     * is queued, not lost.
     */
    private suspend fun sendingTimeline(match: Match): Timeline {
        checkKey(match)
        val since = checkMark(match)
        val room = roomFor(match, membersFromServer = false)
        allowSending(room, match, since)
        return timelines[match.id] ?: room.timeline().also { timelines[match.id] = it }
    }

    /** Nothing is sent until the match's security key was checked, or while a new one isn't accepted. */
    private suspend fun checkKey(match: Match) {
        withTimeoutOrNull(5000) { identityChecked.first { match.id in it } }
            ?: throw FriendlyException("This chat isn't ready yet. Try again in a moment.")
        // Their key may only have come up after the chat was opened: they set up chat later.
        client?.let { if (chatPins(it.userId()).chats[match.id]?.key == null) compareKey(match) }
        if (match.id in keyChangedIds.value) throw KeyChangedException()
    }

    override suspend fun send(match: Match, text: String, replyTo: String?) {
        val timeline = sendingTimeline(match)
        // Not Timeline.sendReply: that tells the server which message is answered (see markToHtml).
        timeline.send(if (replyTo == null) messageEventContentFromMarkdown(text) else messageEventContentFromHtml(text, markToHtml(replyTo)))
    }

    override suspend fun sendPhoto(match: Match, photo: PreparedPhoto) {
        // Same checks as a text message. In an encrypted room the SDK encrypts the file and its
        // thumbnail before uploading, so the server only ever stores ciphertext.
        val timeline = sendingTimeline(match)
        val info = ImageInfo(
            height = photo.height.toULong(),
            width = photo.width.toULong(),
            mimetype = "image/jpeg",
            size = photo.jpeg.size.toULong(),
            thumbnailInfo = ThumbnailInfo(
                height = photo.thumbHeight.toULong(),
                width = photo.thumbWidth.toULong(),
                mimetype = "image/jpeg",
                size = photo.thumb.size.toULong(),
            ),
            thumbnailSource = null,
            blurhash = null,
            isAnimated = false,
        )
        val params = UploadParameters(
            source = UploadSource.Data(photo.jpeg, "photo.jpg"),
            caption = null,
            formattedCaption = null,
            mentions = null,
            inReplyTo = null,
        )
        timeline.sendImage(params, UploadSource.Data(photo.thumb, "thumbnail.jpg"), info).join()
    }

    override suspend fun photoBytes(photo: ChatPhoto, thumbnail: Boolean): ByteArray {
        val c = existingClient() ?: throw NoChatYetException()
        val key = if (thumbnail) photo.thumbnail ?: photo.source else photo.source
        // The SDK fetches the file and decrypts it with the key from the (encrypted) message.
        return MediaSource.fromJson(key).use { c.getMediaContent(it) }
    }

    override suspend fun retrySend(match: Match, messageId: String) {
        val timeline = sendingTimeline(match)
        val id = failedSends.remove(messageId) ?: return
        timeline.retrySend(id, SendTarget.Event)
    }

    // None of the checks for sending: this tells nobody anything, and must also work while sending is held.
    // So it doesn't wait in the send queue either (Timeline.redactEvent would): it's done once the server
    // has done it, or it fails. Leaving the chat meanwhile doesn't stop it.
    override suspend fun unsend(match: Match, messageId: String) {
        val timeline = timelines[match.id] ?: throw NoChatYetException()
        val room = watched[match.id]?.room ?: throw NoChatYetException()
        // Not there under this id any more, so it may still be there under another: that's never "done".
        val found = ownSends[match.id]?.get(messageId) ?: throw NoChatYetException()
        withContext(NonCancellable) {
            withTimeoutOrNull(20_000) {
                val now = AtomicReference(found)
                // Followed here, since the chat's own list stops when the chat is left.
                val items = mutableListOf<TimelineItem>()
                val handle = timeline.addListener(object : TimelineListener {
                    override fun onUpdate(diff: List<TimelineDiff>) = synchronized(items) {
                        diff.forEach { items.apply(it) }
                        items.firstOrNull { it.uniqueId().id == messageId }?.asEvent()?.let { now.set(it.eventOrTransactionId) }
                        Unit
                    }
                })
                try {
                    while (true) {
                        val id = now.get()
                        if (id is EventOrTransactionId.EventId) {
                            room.redact(id.eventId, null)
                            break
                        }
                        if (timeline.abortSend(id, SendTarget.Event)) break
                        // Just being sent: it can be removed as soon as it has arrived.
                        delay(300)
                    }
                } finally {
                    handle.cancel()
                }
                true
            }
        } ?: throw IOException("No answer from the chat server")
    }

    override suspend fun trustNewIdentity(match: Match) {
        val room = roomFor(match, membersFromServer = false)
        val identity = client().encryption().userIdentity(match.matrixUserId, true)
        if (identity != null) {
            // For a match we had verified, the warning only clears once that verification is withdrawn.
            if (identity.wasPreviouslyVerified()) identity.withdrawVerification()
            identity.pin()
            identity.masterKey()?.let { rememberKey(match, it, client().userId()) }
        }
        otherKeys -= match.id
        keyChangedIds.update { it - match.id }
        // The held messages go out below, so the room is checked like on every send.
        val since = checkMark(match)
        checkRoom(room, match, fromServer = false)
        allowSending(room, match, since)
        heldSends[match.id]?.forEach { id -> runCatching { timelines[match.id]?.retrySend(id, SendTarget.Event) } }
    }

    /** One request with reset: the "Move here" tap is the only thing that asks for it. */
    override suspend fun moveChatsToThisPhone(): Unit = lock.withLock {
        withContext(NonCancellable) {
            val token = store.apiToken() ?: throw SignedOutException()
            // Asked first: if the server says no, or can't be reached, everything on this phone stays.
            val moved = MovedChats(credentials(reset = true, token), token)
            // Signed out while asking: chats stay here for whoever they belong to.
            if (store.apiToken() != token) throw SignedOutException()
            tearDown()
            // The chats come along with their old messages: those aren't new.
            seenLock.withLock { startSeenTimes(existingChats = true) }
            openClient(provision = true, moved)
        }
    }

    override suspend fun signOut() {
        lock.withLock {
            tearDown()
            chatsElsewhere = false
            rateLimitedUntil = 0L
        }
    }

    /** Ends the chat session and removes this phone's chat store. Call with [lock] held. */
    private suspend fun tearDown() {
        run {
            restartJob?.cancel()
            restartJob = null
            paused = true
            lostTouch()
            backupJob?.cancel()
            backupJob = null
            signJob?.cancel()
            signJob = null
            delegateHandle?.cancel()
            delegateHandle = null
            endedDevice.value = null
            watched.values.forEach { it.info.cancel(); it.key.cancel() }
            watched.clear()
            syncStateHandle?.cancel()
            syncStateHandle = null
            roomListHandle?.cancel()
            roomListHandle = null
            sendQueueHandle?.cancel()
            sendQueueHandle = null
            failedSends.clear()
            runCatching { sync?.stop() }
            val c = client
            if (c != null) {
                runCatching { c.logout() }
            } else {
                // Chat wasn't opened since the app started: still end the session on the server.
                store.matrixSession()?.let { runCatching { logoutSaved(it) } }
            }
            client = null
            sync = null
            paused = false
            timelines.clear()
            roomIds.clear()
            heldSends.clear()
            ownSends.clear()
            phoneSigned = false
            parkedSends.clear()
            parkedTried.clear()
            keyChangedIds.value = emptySet()
            identityChecked.value = emptySet()
            otherKeys.clear()
            freshJob = null
            messageWatches.values.forEach { it.cancel() }
            messageWatches.clear()
            haveChat.clear()
            waitingIds.value = emptySet()
            unreadIds.value = emptySet()
            drafts.clear()
            replies.clear()
            unsent.value = emptyMap()
            nextSetupAt = 0L
            keyLaterUntil = 0L
            seenLock.withLock {
                seen = null
                store.setChatSeen(null)
            }
            verifier = null
            verificationState.value = VerificationState.Idle
            backupState.value = BackupStatus.Off
            keyToSave.value = null
            store.setMatrixSession(null)
            store.setClaimPending(false)
            store.setMatrixDevicePassword(null)
            store.forgetMatrixStorePassphrase()
            deleteChatStore()
        }
    }

    /** Removes this phone's chat store (the SDK's database and cache). */
    private fun deleteChatStore() {
        File(context.filesDir, "matrix").deleteRecursively()
        File(context.cacheDir, "matrix").deleteRecursively()
    }

    /**
     * The API session expired. Only sync stops: the chat account, its keys and the recovery key
     * stay on this phone, so signing in again brings everything back.
     */
    suspend fun pause() {
        drafts.clear()
        replies.clear()
        unsent.value = emptyMap()
        lock.withLock {
            if (client != null && !paused) {
                paused = true
                lostTouch()
                runCatching { sync?.stop() }
            }
            verificationState.value = VerificationState.Idle
        }
    }

    /** After sign-in: chats kept on this phone for a different Vindhu account are removed. */
    suspend fun forgetOtherAccount(matrixUserId: String) {
        // "Chats are on another phone" was learned for one account only.
        if (signedInMatrixUser != matrixUserId) {
            // A chat setup the last account started may still be running: once it's done, what it saved shows below.
            lock.withLock { }
            chatsElsewhere = false
            rateLimitedUntil = 0L
            nextSetupAt = 0L
            signedInMatrixUser = matrixUserId
        }
        // The recovery key outlives the session (moving chats keeps it), so it's checked on its own:
        // after a move that didn't finish, it can be the only thing left of the last account.
        // A key saved before owners were recorded is only known to be someone else's when another
        // account's session is still here; with no session (a move that didn't finish) it stays.
        // Signing out comes first: a backup still being set up could otherwise save its key after this.
        val saved = store.matrixSession()
        if (saved != null && saved.userId != matrixUserId) signOut()
        // Without a session nothing says whose chats these times are for (a move that didn't finish).
        if (saved == null) {
            seenLock.withLock {
                seen = null
                store.setChatSeen(null)
            }
        }
        if (store.chatPins()?.let { it.owner != matrixUserId } == true) store.setChatPins(null)
        val owner = store.recoveryKeyOwner()
        val key = store.recoveryKey()
        if (key != null && owner == null && saved?.userId == matrixUserId) {
            store.setRecoveryKey(key, matrixUserId, unsaved = store.recoveryKeyUnsaved(), useless = store.recoveryKeyUseless())
        } else if (key != null && (if (owner != null) owner != matrixUserId else saved != null && saved.userId != matrixUserId)) {
            store.setRecoveryKey(null, null)
        } else if (key == null && saved?.userId != matrixUserId) {
            // Nothing saved, and this phone starts anew: what was being replaced was another account's, or an old session's.
            store.setRecoveryKey(null, null)
        }
    }

    /** Matrix client-server API: log out a stored session without starting the SDK. */
    private suspend fun logoutSaved(saved: StoredMatrixSession) = withContext(Dispatchers.IO) {
        checkHomeserver(saved.homeserverUrl)
        val req = Request.Builder()
            .url(saved.homeserverUrl.trimEnd('/') + "/_matrix/client/v3/logout")
            .header("Authorization", "Bearer ${saved.accessToken}")
            .post("{}".toRequestBody("application/json".toMediaType()))
            .build()
        http.newCall(req).execute().close()
    }

    /** Matrix client-server API: removes the chat backup. The SDK only does that for a backup this phone can open, or with a new identity. */
    private suspend fun deleteServerBackup(owner: String) = withContext(Dispatchers.IO) {
        val saved = store.matrixSession()?.takeIf { it.userId == owner } ?: throw SignedOutException()
        checkHomeserver(saved.homeserverUrl)
        val url = saved.homeserverUrl.trimEnd('/') + "/_matrix/client/v3/room_keys/version"
        fun request(url: String) = Request.Builder().url(url).header("Authorization", "Bearer ${saved.accessToken}")
        // Behind the newest there can be older ones.
        repeat(10) {
            val version = http.newCall(request(url).build()).execute().use { res ->
                if (res.code == 404) return@withContext
                if (!res.isSuccessful) throw IOException("No answer from the chat server")
                Json.parseToJsonElement(res.body.string()).jsonObject.getValue("version").jsonPrimitive.content
            }
            http.newCall(request("$url/${android.net.Uri.encode(version)}").delete().build()).execute().use { res ->
                if (!res.isSuccessful && res.code != 404) throw IOException("No answer from the chat server")
            }
        }
    }

    /** Matrix client-server API: change password, authenticating with the current one. */
    private suspend fun changePassword(homeserver: String, accessToken: String, userId: String, current: String, new: String) =
        withContext(Dispatchers.IO) {
            val body = buildJsonObject {
                put("new_password", new)
                put("logout_devices", false)
                put("auth", buildJsonObject {
                    put("type", "m.login.password")
                    put("identifier", buildJsonObject { put("type", "m.id.user"); put("user", userId) })
                    put("password", current)
                })
            }.toString()
            val req = Request.Builder()
                .url(homeserver.trimEnd('/') + "/_matrix/client/v3/account/password")
                .header("Authorization", "Bearer $accessToken")
                .post(body.toRequestBody("application/json".toMediaType()))
                .build()
            http.newCall(req).execute().use { res ->
                if (!res.isSuccessful) throw FriendlyException("Couldn't set up chat on this phone. Try again.")
            }
        }

    private fun randomPassword(): String {
        val bytes = ByteArray(32).also { SecureRandom().nextBytes(it) }
        return Base64.encodeToString(bytes, Base64.NO_WRAP or Base64.URL_SAFE or Base64.NO_PADDING)
    }

    private companion object {
        const val RESTART_MIN_MS = 2_000L
        const val RESTART_MAX_MS = 60_000L
        /** After a 429 from the credentials endpoint, no new request for this long. */
        const val RATE_LIMIT_PAUSE_MS = 5 * 60_000L
        /** After a background setup failed, it isn't tried again by itself for this long. */
        const val SETUP_RETRY_MS = 5 * 60_000L
        const val KEY_LATER_MS = 24 * 60 * 60_000L
        val BACKUP_FAILED = BackupStatus.Failed("Couldn't turn on chat backup. It'll try again next time.")
        /** In the seen times: everything sent before this counts as seen, in every chat. */
        const val ALL_CHATS = "*"
    }
}

private fun MutableList<TimelineItem>.apply(diff: TimelineDiff) {
    when (diff) {
        is TimelineDiff.Append -> addAll(diff.values)
        is TimelineDiff.Clear -> clear()
        is TimelineDiff.PushFront -> add(0, diff.value)
        is TimelineDiff.PushBack -> add(diff.value)
        is TimelineDiff.PopFront -> if (isNotEmpty()) removeAt(0)
        is TimelineDiff.PopBack -> if (isNotEmpty()) removeAt(lastIndex)
        is TimelineDiff.Insert -> add(diff.index.toInt(), diff.value)
        is TimelineDiff.Set -> set(diff.index.toInt(), diff.value)
        is TimelineDiff.Remove -> removeAt(diff.index.toInt())
        is TimelineDiff.Truncate -> subList(diff.length.toInt(), size).clear()
        is TimelineDiff.Reset -> { clear(); addAll(diff.values) }
    }
}

/**
 * Whether a media source is an encrypted file. Unencrypted media in a chat could only come from
 * a modified app (and the server could read it), so it isn't shown.
 */
private fun isEncryptedMedia(sourceJson: String): Boolean =
    runCatching { Json.parseToJsonElement(sourceJson).jsonObject.containsKey("file") }.getOrDefault(false)

/** Verification requests etc. arrive as messages with a fallback text meant for other apps. */
private fun MessageType.isLeftOut() = this is MessageType.Other || this is MessageType.Image && !isEncryptedMedia(content.source.toJson())

/** What's left of a message that was taken back. */
internal fun ChatMessage.asRemoved() = ChatMessage(id, "Message removed", isOwn, timestamp, removed = true, eventId = eventId)

/** A message the chat shows: not someone joining, or a request to check the chat's security. */
private fun TimelineItemContent.isShownMessage(): Boolean =
    when (val kind = (this as? TimelineItemContent.MsgLike)?.content?.kind) {
        // The chat leaves some out (see toMessage), so it couldn't take away the dot for one.
        is MsgLikeKind.Message -> kind.content.isEdited || !kind.content.msgType.isLeftOut()
        is MsgLikeKind.UnableToDecrypt -> true
        // Shown as removed; it can still be the news they hadn't seen.
        is MsgLikeKind.Redacted -> true
        else -> false
    }

private fun EventTimelineItem.waitedForSigning() =
    (localSendState as? EventSendState.SendingFailed)?.error is QueueWedgeError.CrossVerificationRequired

private fun TimelineItem.toMessage(allowedSenders: Set<String>): ChatMessage? {
    val event = asEvent() ?: return null
    if (event.sender !in allowedSenders) return null
    val eventId = (event.eventOrTransactionId as? EventOrTransactionId.EventId)?.eventId
    // Taken back: there's nothing left that could have been encrypted, so the checks below don't apply.
    if ((event.content as? TimelineItemContent.MsgLike)?.content?.kind is MsgLikeKind.Redacted) {
        return ChatMessage(uniqueId().id, "", event.isOwn, event.timestamp.toLong(), eventId = eventId).asRemoved()
    }
    // A message that wasn't encrypted could have been written by the server (or a modified app),
    // and would look like a real one: it isn't shown. Local echoes have no shield.
    val anyShield = runCatching { event.lazyProvider.getShields(false) }
        .getOrElse { ShieldState.Red(TimelineEventShieldStateCode.UNKNOWN_DEVICE) }
    val shield = anyShield as? ShieldState.Red
    // Encrypted by someone other than the account it claims to be from: not shown either.
    if (shield?.code == TimelineEventShieldStateCode.SENT_IN_CLEAR || shield?.code == TimelineEventShieldStateCode.MISMATCHED_SENDER) return null
    // Any other red shield: from a device the sender never confirmed (or that changed). That can be
    // innocent (a new phone still settling in) but could also be a device someone else added. That
    // goes for my own account too: what this phone sent itself never gets one.
    val unconfirmed = shield != null
    // Grey: the key came from the chat backup, which doesn't prove who made it. Normal after moving
    // phones, but the server could also put a key of its own in there.
    val fromBackup = anyShield is ShieldState.Grey
    val content = event.content as? TimelineItemContent.MsgLike ?: return null
    val id = uniqueId().id
    val ts = event.timestamp.toLong()
    return when (val kind = content.content.kind) {
        // Our own photo, while it uploads, points at a local copy: only what came back from the server is checked.
        is MsgLikeKind.Message -> if (kind.content.msgType.let { it is MessageType.Other || event.localSendState == null && it.isLeftOut() }) {
            // Changed into something the chat leaves out, by a modified app: it was there, so it doesn't just vanish.
            if (kind.content.isEdited) ChatMessage(id, "", event.isOwn, ts, eventId = eventId).asRemoved() else null
        } else ChatMessage(
            id = id,
            body = if (kind.content.msgType is MessageType.Image) "Photo" else kind.content.body,
            photo = (kind.content.msgType as? MessageType.Image)?.content?.let { img ->
                ChatPhoto(
                    source = img.source.toJson(),
                    // Only what's surely my own: a preview from a modified app could be another picture than the photo.
                    thumbnail = img.info?.thumbnailSource?.toJson()?.takeIf { event.isOwn && !unconfirmed && !fromBackup && isEncryptedMedia(it) },
                    width = img.info?.width?.toInt() ?: 0,
                    height = img.info?.height?.toInt() ?: 0,
                )
            },
            isOwn = event.isOwn,
            timestamp = ts,
            pending = event.localSendState is EventSendState.NotSentYet,
            failed = (event.localSendState as? EventSendState.SendingFailed)?.let { it.error !is QueueWedgeError.IdentityViolations } == true,
            identityChanged = (event.localSendState as? EventSendState.SendingFailed)?.error is QueueWedgeError.IdentityViolations,
            unconfirmedSender = unconfirmed,
            fromBackup = fromBackup,
            edited = kind.content.isEdited,
            eventId = eventId,
            // Never content.inReplyTo: the server can add that to any message.
            replyTo = markFromHtml((kind.content.msgType as? MessageType.Text)?.content?.formatted?.body),
        )
        is MsgLikeKind.UnableToDecrypt -> ChatMessage(id, "", event.isOwn, ts, undecryptable = true, eventId = eventId)
        else -> null
    }
}
