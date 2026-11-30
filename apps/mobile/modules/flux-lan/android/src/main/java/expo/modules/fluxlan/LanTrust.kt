package expo.modules.fluxlan

import android.content.Context
import java.lang.reflect.InvocationTargetException
import java.net.InetSocketAddress
import java.net.Socket
import java.net.URI
import java.security.KeyStore
import java.security.MessageDigest
import java.security.Provider
import java.security.Security
import java.security.cert.CertificateException
import java.security.cert.X509Certificate
import javax.net.ssl.ManagerFactoryParameters
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLEngine
import javax.net.ssl.SSLSocket
import javax.net.ssl.TrustManager
import javax.net.ssl.TrustManagerFactory
import javax.net.ssl.TrustManagerFactorySpi
import javax.net.ssl.X509ExtendedTrustManager
import javax.net.ssl.X509TrustManager

/**
 * App-wide trust for a Flux Server's generated LAN certificate.
 *
 * A highest-priority TrustManagerFactory wraps Android's own (network security
 * config, system and user CAs stay in charge) and additionally accepts a leaf
 * certificate whose SHA-256 fingerprint the user confirmed. Working at this
 * level covers fetch, images, video and downloads alike. With no confirmed
 * fingerprints it changes nothing.
 */
object LanTrust {
  private const val PROVIDER = "FluxLanTrust"
  private const val PREFS = "flux-lan"
  private const val KEY = "pins"

  @Volatile
  var pins: Set<String> = emptySet()
    private set

  fun install(context: Context) {
    pins = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getStringSet(KEY, emptySet()).orEmpty()
    if (Security.getProvider(PROVIDER) == null) Security.insertProviderAt(TrustProvider(), 1)
  }

  fun trust(context: Context, fingerprint: String) {
    pins = pins + fingerprint
    context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putStringSet(KEY, pins).apply()
  }

  /**
   * The certificate a server presents and whether this app already trusts it,
   * so the user can compare the fingerprint with the one Flux Server shows.
   */
  fun peek(url: String): Map<String, Any>? {
    val uri = runCatching { URI(url) }.getOrNull() ?: return null
    if (uri.scheme != "https" || uri.host == null) return null
    var chain: Array<X509Certificate>? = null
    val capture = object : X509TrustManager {
      override fun checkClientTrusted(certs: Array<out X509Certificate>?, authType: String?) = Unit
      override fun checkServerTrusted(certs: Array<out X509Certificate>?, authType: String?) {
        chain = certs?.map { it }?.toTypedArray()
      }
      override fun getAcceptedIssuers(): Array<X509Certificate> = emptyArray()
    }
    val context = SSLContext.getInstance("TLS").apply { init(null, arrayOf<TrustManager>(capture), null) }
    runCatching {
      Socket().use { plain ->
        plain.connect(InetSocketAddress(uri.host, if (uri.port > 0) uri.port else 443), 8_000)
        (context.socketFactory.createSocket(plain, uri.host, plain.port, false) as SSLSocket).use { it.startHandshake() }
      }
    }
    val certs = chain?.takeIf { it.isNotEmpty() } ?: return null
    val fingerprint = fingerprint(certs[0])
    val trusted = fingerprint in pins || runCatching { systemTrustManager().checkServerTrusted(certs, "GENERIC") }.isSuccess
    return mapOf("fingerprint" to fingerprint, "trusted" to trusted)
  }

  fun fingerprint(certificate: X509Certificate): String =
    MessageDigest.getInstance("SHA-256").digest(certificate.encoded).joinToString(":") { "%02X".format(it) }

  internal fun pinned(chain: Array<out X509Certificate>?): Boolean {
    val leaf = chain?.firstOrNull() ?: return false
    return fingerprint(leaf) in pins && runCatching { leaf.checkValidity() }.isSuccess
  }

  internal fun nextFactory(): TrustManagerFactory {
    val provider = Security.getProviders("TrustManagerFactory.PKIX").first { it.name != PROVIDER }
    return TrustManagerFactory.getInstance("PKIX", provider)
  }

  private fun systemTrustManager(): X509TrustManager =
    nextFactory().apply { init(null as KeyStore?) }.trustManagers.filterIsInstance<X509TrustManager>().first()

  @Suppress("DEPRECATION")
  private class TrustProvider : Provider(PROVIDER, 1.0, "Flux Server LAN certificate fingerprints") {
    init {
      put("TrustManagerFactory.PKIX", PinnedTrustManagerFactory::class.java.name)
      put("Alg.Alias.TrustManagerFactory.X509", "PKIX")
      put("Alg.Alias.TrustManagerFactory.X.509", "PKIX")
    }
  }
}

/** Instantiated by name through [java.security.Provider]. */
class PinnedTrustManagerFactory : TrustManagerFactorySpi() {
  private val delegate = LanTrust.nextFactory()

  override fun engineInit(keyStore: KeyStore?) = delegate.init(keyStore)

  override fun engineInit(spec: ManagerFactoryParameters?) = delegate.init(spec)

  override fun engineGetTrustManagers(): Array<TrustManager> =
    delegate.trustManagers.map { if (it is X509TrustManager) PinnedTrustManager(it) else it }.toTypedArray()
}

internal class PinnedTrustManager(private val delegate: X509TrustManager) : X509ExtendedTrustManager() {
  private inline fun guard(chain: Array<out X509Certificate>?, check: () -> Unit) {
    try {
      check()
    } catch (error: CertificateException) {
      if (!LanTrust.pinned(chain)) throw error
    }
  }

  override fun checkServerTrusted(chain: Array<out X509Certificate>?, authType: String?) =
    guard(chain) { delegate.checkServerTrusted(chain, authType) }

  override fun checkServerTrusted(chain: Array<out X509Certificate>?, authType: String?, socket: Socket?) = guard(chain) {
    (delegate as? X509ExtendedTrustManager)?.checkServerTrusted(chain, authType, socket)
      ?: delegate.checkServerTrusted(chain, authType)
  }

  override fun checkServerTrusted(chain: Array<out X509Certificate>?, authType: String?, engine: SSLEngine?) = guard(chain) {
    (delegate as? X509ExtendedTrustManager)?.checkServerTrusted(chain, authType, engine)
      ?: delegate.checkServerTrusted(chain, authType)
  }

  /** Hostname-aware check that `X509TrustManagerExtensions` (OkHttp, network security config) calls. */
  @Suppress("unused")
  fun checkServerTrusted(chain: Array<X509Certificate>, authType: String, host: String): List<X509Certificate> {
    if (LanTrust.pinned(chain)) return chain.toList()
    val method = runCatching {
      delegate.javaClass.getMethod("checkServerTrusted", Array<X509Certificate>::class.java, String::class.java, String::class.java)
    }.getOrNull()
    if (method == null) {
      delegate.checkServerTrusted(chain, authType)
      return chain.toList()
    }
    try {
      @Suppress("UNCHECKED_CAST")
      return method.invoke(delegate, chain, authType, host) as List<X509Certificate>
    } catch (error: InvocationTargetException) {
      throw error.targetException
    }
  }

  override fun checkClientTrusted(chain: Array<out X509Certificate>?, authType: String?) =
    delegate.checkClientTrusted(chain, authType)

  override fun checkClientTrusted(chain: Array<out X509Certificate>?, authType: String?, socket: Socket?) =
    (delegate as? X509ExtendedTrustManager)?.checkClientTrusted(chain, authType, socket) ?: delegate.checkClientTrusted(chain, authType)

  override fun checkClientTrusted(chain: Array<out X509Certificate>?, authType: String?, engine: SSLEngine?) =
    (delegate as? X509ExtendedTrustManager)?.checkClientTrusted(chain, authType, engine) ?: delegate.checkClientTrusted(chain, authType)

  override fun getAcceptedIssuers(): Array<X509Certificate> = delegate.acceptedIssuers
}
