package org.vindhu.app.chat

import java.security.KeyStore
import java.security.cert.X509Certificate

/**
 * The phone's built-in trusted root certificates, for the Matrix SDK's HTTPS client.
 *
 * The SDK's default verifier (rustls-platform-verifier) needs a JNI setup step that the Android
 * bindings don't expose, so every HTTPS request fails with "Expect rustls-platform-verifier to be
 * initialized". Instead we hand it Android's system roots and turn its built-in ones off, which
 * trusts exactly what the phone trusts for apps (system CAs only, like Android's default network
 * security config; user-installed CAs are left out).
 */
internal object SystemCertificates {
    val der: List<ByteArray> by lazy {
        val store = KeyStore.getInstance("AndroidCAStore").apply { load(null) }
        store.aliases().toList()
            .filter { it.startsWith("system:") }
            .mapNotNull { (store.getCertificate(it) as? X509Certificate)?.encoded }
    }
}
