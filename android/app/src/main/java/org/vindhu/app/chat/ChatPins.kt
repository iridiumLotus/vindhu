package org.vindhu.app.chat

import kotlinx.serialization.Serializable
import org.vindhu.app.data.Match

/**
 * The chat account and room a match had the first time its chat was opened on this phone, and the security
 * [key] this phone last accepted for them (null until it's known).
 */
@Serializable
data class ChatPin(val userId: String, val roomId: String, val key: String? = null)

/**
 * What this phone remembers about its chats. Account and room never change for a match, so a match that
 * suddenly points somewhere else is the server passing off another account as them. The SDK can't
 * notice that by itself: it remembers security keys per chat account, and a new account has none.
 * It also forgets those keys when chats are moved to this phone again; these stay, so a key swapped at
 * that moment is noticed too.
 */
@Serializable
data class ChatPins(val owner: String, val chats: Map<String, ChatPin> = emptyMap()) {
    /** [roomId] is null while the match has no room yet. */
    fun allow(match: Match, roomId: String?): Boolean {
        if (!isTheirAccount(match, owner)) return false
        val pin = chats[match.id] ?: return true
        return pin.userId == match.matrixUserId && (roomId == null || pin.roomId == roomId)
    }

    /** The first account and room stay. */
    fun remember(match: Match, roomId: String): ChatPins =
        if (match.id in chats) this else copy(chats = chats + (match.id to ChatPin(match.matrixUserId, roomId)))

    /** Only for a chat that's remembered already. [key] is [UNACCEPTED_KEY] while none is accepted. */
    fun rememberKey(match: Match, key: String): ChatPins =
        chats[match.id]?.let { copy(chats = chats + (match.id to it.copy(key = key))) } ?: this
}

/** Remembered for a match whose key had changed before one was: no real key is the same, so the warning outlasts a move. */
const val UNACCEPTED_KEY = "changed"

/** Chat accounts are named after the profile they belong to, on the same server as [me]. Never my own: that would look checked. */
fun isTheirAccount(match: Match, me: String): Boolean =
    match.matrixUserId != me && match.matrixUserId == "@u_" + match.profile.id.replace("-", "").lowercase() + ":" + me.substringAfter(':')
