package org.vindhu.app.chat

/**
 * Emoji verification between two matches (Matrix SAS, the same idea as Telegram's key emoji).
 *
 * Both phones turn the encryption keys they see into 7 emoji. If the two people compare them on a
 * call or in person and they match, nobody (not even Vindhu's server) is in the middle of the chat.
 */
sealed interface VerificationState {
    data object Idle : VerificationState

    /** We asked; waiting for them to accept on their phone. */
    data class Requesting(val name: String) : VerificationState

    /** They asked us. `ownDevice`: the request comes from a new sign-in to my own chat account. */
    data class Incoming(val userId: String, val name: String, val flowId: String, val ownDevice: Boolean = false) : VerificationState

    /** Accepted; the phones are exchanging keys. */
    data class Starting(val name: String) : VerificationState

    /** Show these and ask the user whether the other phone shows exactly the same. */
    data class Compare(val name: String, val emoji: List<VerificationEmoji>) : VerificationState

    /** We said they match; waiting for the other person to say the same. */
    data class WaitingForThem(val name: String) : VerificationState

    data class Verified(val name: String) : VerificationState

    /** Cancelled by either side. `mismatch` means someone said the emoji didn't match. */
    data class Cancelled(val name: String, val mismatch: Boolean) : VerificationState

    data class Failed(val name: String) : VerificationState
}

data class VerificationEmoji(val symbol: String, val description: String)

/**
 * Keeps one person from covering the app with verification requests (or making it look them up over
 * and over): after "Not now", or three requests in ten minutes, their next ones are ignored for a
 * while. They can still be asked first.
 */
class VerificationRequestLimit(private val now: () -> Long = { System.nanoTime() / 1_000_000 }) {
    private val takenAt = mutableMapOf<String, List<Long>>()
    private val mutedUntil = mutableMapOf<String, Long>()

    /** Counts a request from [userId]. False if it should be ignored. */
    @Synchronized
    fun take(userId: String): Boolean {
        val recent = takenAt[userId].orEmpty().filter { now() - it < WINDOW_MS }
        if (now() < (mutedUntil[userId] ?: Long.MIN_VALUE) || recent.size >= MAX_REQUESTS) return false
        takenAt[userId] = recent + now()
        return true
    }

    @Synchronized
    fun declined(userId: String) {
        mutedUntil[userId] = now() + PAUSE_MS
    }

    private companion object {
        const val MAX_REQUESTS = 3
        const val WINDOW_MS = 10 * 60_000L
        const val PAUSE_MS = 5 * 60_000L
    }
}

/** Used by demo mode and screenshots: the real emoji come from the SDK. */
val DemoVerificationEmoji = listOf(
    VerificationEmoji("🐶", "Dog"), VerificationEmoji("🔑", "Key"), VerificationEmoji("🌴", "Palm tree"),
    VerificationEmoji("🎸", "Guitar"), VerificationEmoji("🐟", "Fish"), VerificationEmoji("⚓", "Anchor"),
    VerificationEmoji("🌙", "Moon"),
)
