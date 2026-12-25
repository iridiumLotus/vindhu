package org.vindhu.app.data

import java.io.IOException

/** An error whose message is already a plain sentence for people, so it can be shown as is. */
open class FriendlyException(message: String) : Exception(message)

/** "45 seconds", "1 minute", "12 minutes". */
fun waitText(seconds: Int): String = when {
    seconds < 60 -> "$seconds seconds"
    else -> ((seconds + 59) / 60).let { if (it == 1) "1 minute" else "$it minutes" }
}

/**
 * A plain sentence for an API error, or null when there's nothing more useful to say than the caller's fallback.
 * `retryAfterSeconds` comes with sign-in limits; when the server leaves it out (someone keeps retrying), we
 * don't guess a time either.
 */
fun apiErrorMessage(status: Int, code: String, retryAfterSeconds: Int? = null): String? = when {
    code == "too_many_requests" && retryAfterSeconds != null -> "Too many codes for this email. Try again in ${waitText(retryAfterSeconds)}."
    code == "too_many_attempts" && retryAfterSeconds != null -> "Too many wrong codes. Try again in ${waitText(retryAfterSeconds)}."
    code == "code_used_up" -> "Too many wrong tries for this code. Tap Resend code to get a new one."
    code == "code_expired" -> "This code has expired. Tap Resend code to get a new one."
    code == "try_later" || code == "too_many_requests" || code == "too_many_attempts" -> "Too many tries. Please try again later."
    status == 429 -> "Too many tries. Please wait a few minutes and try again."
    code == "fresh_sign_in_required" -> "For your safety, sign in again before you move your chats."
    code == "chat_already_set_up" -> "Your chats are set up on another phone."
    code == "email_provider_not_accepted" -> "New accounts need a Gmail, iCloud, Outlook, Yahoo or Proton email address. Go back and use one of those."
    code == "banned" -> "This account can't use Vindhu. If you think that's wrong, write to feedback@vindhu.date."
    status == 401 -> "You've been signed out. Sign in again."
    status >= 500 -> "Vindhu isn't responding right now. Try again in a minute."
    else -> null
}

/**
 * What to show people for this error. Raw technical text (HTTP codes, SDK errors) is never shown:
 * anything without a known plain sentence becomes [fallback].
 */
fun Throwable.userMessage(fallback: String = "Something went wrong. Try again."): String = when (this) {
    is ApiException -> apiErrorMessage(status, code, retryAfterSeconds) ?: fallback
    is FriendlyException -> message ?: fallback
    is IOException -> "Couldn't reach Vindhu. Check your connection."
    else -> fallback
}

/** Why an interest couldn't be sent: the daily limit isn't a connection problem. */
fun Throwable.interestMessage(): String =
    when {
        this is ApiException && status == 429 -> "You've sent a lot of interests today. You can send more tomorrow."
        isGone -> "This person isn't available any more."
        else -> userMessage("Couldn't send. Check your connection and try again.")
    }

/** The other person changed something meanwhile (withdrew, was matched, left), so there's nothing left to act on. */
val Throwable.isGone: Boolean get() = this is ApiException && status == 404

/** True when the request never reached Vindhu (no connection, timeout) or the server is down. */
val Throwable.isConnectionProblem: Boolean
    get() = this is IOException || (this is ApiException && (status >= 500 || status == 429))
