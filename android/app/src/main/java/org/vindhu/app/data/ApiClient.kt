package org.vindhu.app.data

import android.os.Build
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.vindhu.app.BuildConfig
import java.util.concurrent.TimeUnit

/** Its message is always a plain sentence (see Errors.kt), so it's safe to show if it slips through. */
class ApiException(val status: Int, val code: String, val retryAfterSeconds: Int? = null) :
    Exception(apiErrorMessage(status, code, retryAfterSeconds) ?: "Something went wrong. Try again.")

/** Thin client for the Vindhu API. Every call is a suspend function on the IO dispatcher. */
class ApiClient(
    private val baseUrl: String,
    private val tokenProvider: suspend () -> String?,
    /** Called when the server rejects our token (expired, revoked, account gone). */
    private val onUnauthorized: () -> Unit = {},
) {
    private val http = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .build()

    val json = Json { ignoreUnknownKeys = true; explicitNulls = false; encodeDefaults = true }
    private val jsonType = "application/json".toMediaType()

    /** [asToken]: a sign-in to speak for instead of the current one. */
    suspend fun raw(method: String, path: String, body: String? = null, asToken: String? = null): String = withContext(Dispatchers.IO) {
        val builder = Request.Builder().url(baseUrl.trimEnd('/') + path)
        val token = asToken ?: tokenProvider()
        token?.let { builder.header("Authorization", "Bearer $it") }
        val reqBody = when {
            body != null -> body.toRequestBody(jsonType)
            method == "GET" || method == "DELETE" -> null
            else -> "{}".toRequestBody(jsonType)
        }
        builder.method(method, reqBody)
        http.newCall(builder.build()).execute().use { res ->
            val text = res.body.string()
            if (!res.isSuccessful) {
                // Only the sign-in that was refused ends, not a newer one that took its place meanwhile.
                if (res.code == 401 && token != null && token == tokenProvider()) onUnauthorized()
                val obj = runCatching { json.decodeFromString<JsonObject>(text) }.getOrNull()
                val code = runCatching { obj?.get("error")?.jsonPrimitive?.content }.getOrNull()
                val retryAfter = runCatching { obj?.get("retryAfter")?.jsonPrimitive?.content?.toIntOrNull() }.getOrNull()
                throw ApiException(res.code, code ?: "http_${res.code}", retryAfter)
            }
            text
        }
    }

    suspend inline fun <reified T> get(path: String): T = json.decodeFromString(raw("GET", path))
    suspend inline fun <reified T> delete(path: String): T = json.decodeFromString(raw("DELETE", path))
    suspend inline fun <reified B, reified T> send(method: String, path: String, body: B): T =
        json.decodeFromString(raw(method, path, json.encodeToString(body)))
    suspend inline fun <reified T> post(path: String): T = json.decodeFromString(raw("POST", path))

    // ---- Typed endpoints ----

    @Serializable data class OtpRequested(val sent: Boolean, val devCode: String? = null)
    @Serializable data class OtpVerified(val token: String, val userId: String, val hasProfile: Boolean)
    @Serializable data class EmailRequest(val email: String)
    @Serializable data class EmailVerify(val email: String, val code: String)
    @Serializable data class ProfilesResponse(val profiles: List<Profile>)
    @Serializable data class BlockedResponse(val blocked: List<BlockedPerson>)
    @Serializable data class InterestsResponse(val interests: List<Interest>)
    @Serializable data class MatchesResponse(val matches: List<Match>)
    @Serializable data class RoomBody(val roomId: String)
    @Serializable data class RoomResponse(val roomId: String?)
    @Serializable data class Evidence(val sender: String, val body: String, val timestamp: Long, val edited: Boolean? = null)
    @Serializable data class ReportBody(val userId: String, val reason: String, val details: String, val evidence: List<Evidence>?)
    @Serializable data class FeedbackBody(val message: String, val email: String?, val platform: String, val appVersion: String, val device: String, val system: String)
    @Serializable data class Ok(val ok: Boolean? = null)

    /** Sign-in: the API emails a one-time code. */
    suspend fun requestEmailCode(email: String): OtpRequested = send("POST", "/v1/auth/email/request", EmailRequest(email))
    suspend fun verifyEmailCode(email: String, code: String): OtpVerified =
        send("POST", "/v1/auth/email/verify", EmailVerify(email, code))
    suspend fun me(): Me = get("/v1/me")
    suspend fun saveProfile(input: ProfileInput): Profile = send("PUT", "/v1/me/profile", input)
    @Serializable data class Break(val paused: Boolean)
    suspend fun setPaused(paused: Boolean) { raw("PUT", "/v1/me/break", json.encodeToString(Break.serializer(), Break(paused))) }
    suspend fun idCheck(): IdCheck = get("/v1/me/id-check")
    @Serializable data class StartIdCheck(val agreed: Boolean, val fullName: String)
    suspend fun startIdCheck(fullName: String): IdCheck = send("POST", "/v1/me/id-check", StartIdCheck(true, fullName))
    @Serializable data class Switch(val on: Boolean)
    suspend fun setCheckedOnly(on: Boolean) { raw("PUT", "/v1/me/checked-only", json.encodeToString(Switch.serializer(), Switch(on))) }
    suspend fun acceptTerms() { raw("POST", "/v1/me/terms") }
    suspend fun deleteAccount() { raw("DELETE", "/v1/me") }
    @Serializable data class PhoneAt(val platform: String, val address: String)

    /** [token]: the sign-in they're for. */
    suspend fun notificationsOn(address: String, token: String) {
        raw("PUT", "/v1/me/notifications", json.encodeToString(PhoneAt("android", address)), asToken = token)
    }

    /** Works after signing out too. */
    suspend fun notificationsOff(address: String) {
        raw("POST", "/v1/notifications/off", json.encodeToString(PhoneAt("android", address)))
    }

    @Serializable data class CredentialsRequest(val reset: Boolean)

    /** One-time chat credentials. `reset` moves chats to this phone and needs a fresh sign-in. */
    suspend fun matrixCredentials(reset: Boolean, token: String): MatrixCredentials =
        json.decodeFromString(raw("POST", "/v1/me/matrix-credentials", json.encodeToString(CredentialsRequest(reset)), token))

    /** Tells the API this phone has replaced the one-time password, so it stops issuing credentials. */
    suspend fun matrixClaimed(token: String) { raw("POST", "/v1/me/matrix-claimed", asToken = token) }

    suspend fun discover(f: DiscoverFilter, cursor: String? = null): DiscoverPage {
        val atoll = f.atoll?.let { "&atoll=" + java.net.URLEncoder.encode(it, "UTF-8") } ?: ""
        val after = cursor?.let { "&cursor=" + java.net.URLEncoder.encode(it, "UTF-8") } ?: ""
        val marital = if (f.maritalStatus.isEmpty()) "" else "&maritalStatus=" + f.maritalStatus.joinToString(",")
        val seeking = if (f.lookingFor.isEmpty()) "" else "&lookingFor=" + f.lookingFor.joinToString(",")
        return get("/v1/discover?minAge=${f.minAge}&maxAge=${f.maxAge}$atoll$marital$seeking$after")
    }

    @Serializable data class InterestBody(val question: String?)
    suspend fun sendInterest(userId: String, question: String?): InterestResult = send("POST", "/v1/interests/$userId", InterestBody(question))
    suspend fun interests(box: InterestBox): List<Interest> =
        get<InterestsResponse>("/v1/interests?box=${box.name.lowercase()}").interests
    suspend fun accept(userId: String): InterestResult = post("/v1/interests/$userId/accept")
    suspend fun decline(userId: String) { raw("POST", "/v1/interests/$userId/decline") }
    suspend fun undoDecline(userId: String) { raw("DELETE", "/v1/interests/$userId/decline") }
    suspend fun withdrawInterest(userId: String) { raw("DELETE", "/v1/interests/$userId") }
    suspend fun setFavorite(userId: String, favorite: Boolean) {
        raw(if (favorite) "PUT" else "DELETE", "/v1/favorites/$userId")
    }
    suspend fun favorites(): List<Profile> = get<ProfilesResponse>("/v1/favorites").profiles
    suspend fun matches(): List<Match> = get<MatchesResponse>("/v1/matches").matches
    suspend fun setMatchRoom(matchId: String, roomId: String): String? =
        send<RoomBody, RoomResponse>("PUT", "/v1/matches/$matchId/room", RoomBody(roomId)).roomId
    suspend fun unmatch(matchId: String) { raw("DELETE", "/v1/matches/$matchId") }
    suspend fun shareName(matchId: String) { raw("POST", "/v1/matches/$matchId/share-name") }
    suspend fun block(userId: String) { raw("POST", "/v1/blocks/$userId") }
    suspend fun blocked(): List<BlockedPerson> = get<BlockedResponse>("/v1/blocks").blocked
    suspend fun unblock(userId: String) { raw("DELETE", "/v1/blocks/$userId") }
    suspend fun setHidden(userId: String, hidden: Boolean) { raw(if (hidden) "POST" else "DELETE", "/v1/hides/$userId") }
    suspend fun report(userId: String, reason: ReportReason, details: String, evidence: List<Evidence>?) {
        raw("POST", "/v1/reports", json.encodeToString(ReportBody(userId, reason.wire, details, evidence)))
    }
    suspend fun sendFeedback(message: String, email: String?) {
        val body = FeedbackBody(
            message, email, "android", "${BuildConfig.VERSION_NAME} (${BuildConfig.VERSION_CODE})",
            "${Build.MANUFACTURER} ${Build.MODEL}", "Android ${Build.VERSION.RELEASE}",
        )
        raw("POST", "/v1/feedback", json.encodeToString(body))
    }
}
