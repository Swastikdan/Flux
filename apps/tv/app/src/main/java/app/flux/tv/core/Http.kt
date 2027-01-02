package app.flux.tv.core

import java.security.KeyStore
import java.security.MessageDigest
import java.security.SecureRandom
import java.security.cert.CertificateException
import java.security.cert.X509Certificate
import java.util.concurrent.TimeUnit
import javax.net.ssl.HostnameVerifier
import javax.net.ssl.HttpsURLConnection
import javax.net.ssl.SSLContext
import javax.net.ssl.TrustManagerFactory
import javax.net.ssl.X509TrustManager
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.ConnectionPool
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.OkHttpClient
import okhttp3.Request

/**
 * One OkHttp client for API calls, artwork (Coil) and video (Media3), so the
 * whole app shares a single connection pool and one TLS policy.
 *
 * Flux Server's LAN listener presents a generated certificate that Fire TV
 * cannot easily install as a CA. The owner confirms its SHA-256 fingerprint
 * once; after that exactly that certificate is trusted, on top of the system store.
 */
object Http {
    lateinit var client: OkHttpClient
        private set
    private lateinit var prefs: Prefs

    private data class Authorization(val origin: HttpUrl, val token: String)
    @Volatile private var authorizations: List<Authorization> = emptyList()

    fun init(prefs: Prefs) {
        this.prefs = prefs
        val system = systemTrustManager()
        val trust = PinningTrustManager(system) { prefs.pinnedCertificates }
        val ssl = SSLContext.getInstance("TLS").apply { init(null, arrayOf(trust), null) }
        val defaultVerifier = HttpsURLConnection.getDefaultHostnameVerifier()
        val verifier = HostnameVerifier { host, session ->
            defaultVerifier.verify(host, session) || runCatching {
                fingerprint(session.peerCertificates[0] as X509Certificate) in prefs.pinnedCertificates
            }.getOrDefault(false)
        }
        client = OkHttpClient.Builder()
            .sslSocketFactory(ssl.socketFactory, trust)
            .hostnameVerifier(verifier)
            .connectionPool(ConnectionPool(4, 2, TimeUnit.MINUTES))
            .connectTimeout(10, TimeUnit.SECONDS)
            .readTimeout(20, TimeUnit.SECONDS)
            .addInterceptor { chain -> chain.proceed(withSessionAuthorization(chain.request())) }
            .build()
    }

    internal fun withSessionAuthorization(request: Request): Request {
        val url = request.url
        val auth = authorizations.firstOrNull {
            url.scheme == it.origin.scheme && url.host == it.origin.host && url.port == it.origin.port
        }
        // Never send a queued action with a replacement account's credentials.
        val owner = request.tag(ServerSession::class.java)
        if (owner != null && owner.token != auth?.token) throw java.io.IOException("Your server account changed. Try again.")
        if (auth == null) return request
        return request.newBuilder().header("Authorization", "Bearer ${auth.token}").build()
    }

    /** Each paired server's token goes only to that server's origin. */
    fun sessions(sessions: List<ServerSession>) {
        authorizations = sessions.mapNotNull { active ->
            active.address.toHttpUrlOrNull()?.let { Authorization(it, active.token) }
        }
    }

    fun trust(fingerprint: String) {
        prefs.pinnedCertificates = prefs.pinnedCertificates + fingerprint
    }

    /**
     * Read the certificate a server presents without trusting it, so the owner
     * can compare the fingerprint with the one shown by Flux Server.
     */
    suspend fun peekCertificate(url: String): String? = withContext(Dispatchers.IO) {
        // Record the leaf during the handshake; OkHttp's cleaned chain is empty for an untrusted server.
        var leaf: X509Certificate? = null
        val capture = object : X509TrustManager {
            override fun checkClientTrusted(chain: Array<X509Certificate>, authType: String) = Unit
            override fun checkServerTrusted(chain: Array<X509Certificate>, authType: String) {
                leaf = chain.firstOrNull()
            }
            override fun getAcceptedIssuers(): Array<X509Certificate> = emptyArray()
        }
        val ssl = SSLContext.getInstance("TLS").apply { init(null, arrayOf(capture), SecureRandom()) }
        val peek = client.newBuilder()
            .apply { interceptors().clear() }
            .followRedirects(false)
            .sslSocketFactory(ssl.socketFactory, capture)
            .hostnameVerifier { _, _ -> true }
            .build()
        runCatching { peek.newCall(Request.Builder().url(url).build()).execute().close() }
        leaf?.let(::fingerprint)
    }

    fun fingerprint(cert: X509Certificate): String =
        MessageDigest.getInstance("SHA-256").digest(cert.encoded)
            .joinToString(":") { "%02X".format(it) }

    private fun systemTrustManager(): X509TrustManager {
        val factory = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm())
        factory.init(null as KeyStore?)
        return factory.trustManagers.filterIsInstance<X509TrustManager>().first()
    }

    private class PinningTrustManager(
        private val system: X509TrustManager,
        private val pins: () -> Set<String>,
    ) : X509TrustManager {
        override fun checkClientTrusted(chain: Array<X509Certificate>, authType: String) =
            system.checkClientTrusted(chain, authType)

        override fun checkServerTrusted(chain: Array<X509Certificate>, authType: String) {
            try {
                system.checkServerTrusted(chain, authType)
            } catch (error: CertificateException) {
                val leaf = chain.firstOrNull() ?: throw error
                if (fingerprint(leaf) !in pins()) throw error
                leaf.checkValidity()
            }
        }

        override fun getAcceptedIssuers(): Array<X509Certificate> = system.acceptedIssuers
    }
}
