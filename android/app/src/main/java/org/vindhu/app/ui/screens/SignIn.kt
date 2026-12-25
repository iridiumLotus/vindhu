package org.vindhu.app.ui.screens

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import org.vindhu.app.data.ApiException
import org.vindhu.app.data.userMessage
import org.vindhu.app.ui.LocalContainer
import androidx.compose.material3.TextButton
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.remember
import kotlinx.coroutines.delay
import org.vindhu.app.ui.glass.ActionButton
import org.vindhu.app.ui.glass.GlassIconButton
import org.vindhu.app.ui.glass.TextInput
import org.vindhu.app.ui.theme.LocalPalette
import androidx.activity.compose.BackHandler

/** The server sends at most one code per address every 30 seconds. */
private const val RESEND_WAIT_MS = 30_000L

@Composable
fun SignInScreen(onBack: () -> Unit, onSignedIn: (String) -> Unit) {
    val palette = LocalPalette.current
    val api = LocalContainer.current.api
    val scope = rememberCoroutineScope()
    var email by rememberSaveable { mutableStateOf("") }
    var code by rememberSaveable { mutableStateOf("") }
    var codeSent by rememberSaveable { mutableStateOf(false) }
    var devHint by rememberSaveable { mutableStateOf<String?>(null) }
    // Not saved: nothing is running any more after Android closed the app in the background.
    var busy by remember { mutableStateOf(false) }
    var error by rememberSaveable { mutableStateOf<String?>(null) }
    var notice by rememberSaveable { mutableStateOf<String?>(null) }
    // The server sends at most one code per address every 30 seconds.
    var resendAt by rememberSaveable { mutableLongStateOf(0L) }
    /** Where the last code went. */
    var sentTo by rememberSaveable { mutableStateOf<String?>(null) }
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(codeSent, resendAt) {
        while (codeSent && now < resendAt) {
            delay(250)
            now = System.currentTimeMillis()
        }
    }
    val resendIn = ((resendAt - now + 999) / 1000).coerceAtLeast(0)

    fun friendly(e: Throwable) = when ((e as? ApiException)?.code) {
        "invalid_email" -> "Enter a valid email address."
        "invalid_code" -> "That code didn't work. Check it and try again."
        "email_failed" -> "Couldn't send the email. Try again in a minute."
        else -> e.userMessage()
    }
    val emailLooksValid = Regex("^[^@\\s]+@[^@\\s]+\\.[^@\\s]{2,}$").matches(email.trim())

    fun sendCode() {
        error = null
        notice = null
        val address = email.trim()
        // Back from the address with the same one: the code already on its way still works.
        if (!codeSent && sentTo == address && System.currentTimeMillis() < resendAt) {
            code = devHint.orEmpty()
            now = System.currentTimeMillis()
            codeSent = true
            return
        }
        busy = true
        scope.launch {
            runCatching { api.requestEmailCode(address) }
                .onSuccess { r ->
                    sentTo = address
                    devHint = r.devCode
                    if (r.devCode != null) code = r.devCode
                    if (codeSent) notice = "We sent a new code."
                    codeSent = true
                    now = System.currentTimeMillis()
                    resendAt = now + RESEND_WAIT_MS
                }
                .onFailure {
                    error = friendly(it)
                    // A limit with a known end: count down to it before offering a new code again.
                    (it as? ApiException)?.retryAfterSeconds?.let { seconds ->
                        now = System.currentTimeMillis()
                        resendAt = maxOf(resendAt, now + seconds * 1000L)
                    }
                }
            busy = false
        }
    }

    // From the code back to the address (a typo), as the arrow does; from there back to the start.
    fun back() {
        if (codeSent) { codeSent = false; code = ""; error = null; notice = null } else onBack()
    }
    BackHandler(onBack = ::back)

    ScrollingPage {
        Spacer(Modifier.height(8.dp))
        GlassIconButton(Icons.AutoMirrored.Rounded.ArrowBack, "Back", onClick = ::back)
        Spacer(Modifier.height(28.dp))
        Text(
            if (codeSent) "Enter your code" else "Your email",
            style = MaterialTheme.typography.headlineMedium,
            color = palette.text,
        )
        Spacer(Modifier.height(6.dp))
        Text(
            if (codeSent) "We sent a 6-digit code to ${email.trim()}. Check your spam folder if you don't see it."
            else "We'll email you a code. Other people on Vindhu never see your email. New accounts need a Gmail, iCloud, Outlook, Yahoo or Proton address. This helps keep out temporary email addresses.",
            style = MaterialTheme.typography.bodyMedium,
            color = palette.textMuted,
        )
        Spacer(Modifier.height(24.dp))
        if (!codeSent) {
            TextInput(
                value = email,
                onValueChange = { email = it.filterNot(Char::isWhitespace).take(254) },
                placeholder = "you@example.com",
                label = "Email address",
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email),
            )
        } else {
            TextInput(
                value = code,
                onValueChange = { code = it.filter(Char::isDigit).take(6) },
                placeholder = "000000",
                label = "6-digit code",
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword),
                textStyle = MaterialTheme.typography.headlineSmall,
            )
            devHint?.let {
                Spacer(Modifier.height(8.dp))
                Text("Test code (filled in for you): $it", style = MaterialTheme.typography.labelMedium, color = palette.textMuted)
            }
            Spacer(Modifier.height(4.dp))
            val canResend = resendIn == 0L && !busy
            TextButton(onClick = ::sendCode, enabled = canResend) {
                Text(
                    if (resendIn > 0) "Resend code in %d:%02d".format(resendIn / 60, resendIn % 60) else "Resend code",
                    color = if (canResend) palette.accent else palette.textMuted,
                    style = MaterialTheme.typography.labelLarge,
                )
            }
        }
        notice?.let {
            Spacer(Modifier.height(8.dp))
            Text(it, color = palette.textMuted, style = MaterialTheme.typography.bodyMedium)
        }
        error?.let {
            Spacer(Modifier.height(12.dp))
            Text(it, color = palette.danger, style = MaterialTheme.typography.bodyMedium)
        }
        Spacer(Modifier.weight(1f))
        Spacer(Modifier.height(16.dp))
        ActionButton(
            text = when {
                busy -> "Please wait…"
                codeSent -> "Verify"
                else -> "Send code"
            },
            onClick = {
                if (!codeSent) {
                    sendCode()
                } else {
                    busy = true
                    error = null
                    notice = null
                    scope.launch {
                        runCatching { onSignedIn(api.verifyEmailCode(email.trim(), code).token) }
                            .onFailure { error = friendly(it) }
                        busy = false
                    }
                }
            },
            modifier = Modifier.fillMaxWidth().padding(bottom = 16.dp),
            prominent = true,
            enabled = !busy && (if (codeSent) code.length == 6 else emailLooksValid),
        )
    }
}
