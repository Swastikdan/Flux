package com.margelo.nitro.app.fluxlibrary

import android.app.*
import android.content.Context
import android.content.Intent
import android.net.*
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.os.Build
import android.os.SystemClock
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import com.margelo.nitro.app.fluxvideo.digestHex
import com.margelo.nitro.app.fluxvideo.pairingCode
import fi.iki.elonen.NanoHTTPD
import java.net.Inet4Address
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.Principal
import java.security.PrivateKey
import java.security.cert.X509Certificate
import java.util.concurrent.Executors
import javax.net.ssl.*
import org.json.JSONArray
import org.json.JSONObject

private data class Movie(val uri: Uri, val name: String)

class PhoneShare : Service(), NsdManager.RegistrationListener {
  companion object {
    private const val STOP = "app.flux.stopShare"
    private const val CHANNEL = "phone-sharing"
    @Volatile private var active: PhoneShare? = null
    @Volatile private var library = emptyList<Movie>()
    @Volatile private var error = ""
    private fun devices(context: Context) = context.getSharedPreferences("paired-tv", MODE_PRIVATE)

    @Synchronized fun command(context: Context, action: String, data: String): String {
      val intent = Intent(context, PhoneShare::class.java)
      when (action) {
        "start" -> {
          check(active == null && library.isEmpty()) { "Sharing is already starting." }
          val items = JSONArray(data)
          val videos = (0 until items.length()).mapNotNull {
            val item = items.getJSONObject(it)
            val uri = Uri.parse(item.getString("uri"))
            if (uri.scheme == "content") Movie(uri, item.getString("name")) else null
          }.distinctBy { it.uri }
          require(videos.isNotEmpty()) { "Add a folder or discover movies and shows first." }
          error = ""
          library = videos
          try { context.startForegroundService(intent) }
          catch (e: Exception) { library = emptyList(); throw e }
        }
        "approve" -> active?.server?.approve(data)
        "forget", "stop" -> {
          if (action == "forget") devices(context).edit().clear().apply()
          library = emptyList()
          context.stopService(intent)
          error = ""
        }
      }
      return JSONObject().put("enabled", library.isNotEmpty()).put("count", library.size)
        .put("paired", devices(context).all.size).put("error", error)
        .put("code", active?.server?.code().orEmpty()).toString()
    }
  }

  private val worker = Executors.newSingleThreadExecutor()
  private val network by lazy { getSystemService(ConnectivityManager::class.java) }
  private val nsd by lazy { getSystemService(NsdManager::class.java) }
  @Volatile private var server: Endpoint? = null
  private var wifi: Network? = null
  private val monitor = object : ConnectivityManager.NetworkCallback() {
    override fun onLost(network: Network) { if (network == wifi) stopSelf() }
    override fun onAvailable(network: Network) { if (network != wifi) stopSelf() }
  }

  override fun onBind(intent: Intent?) = null
  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent?.action == STOP || library.isEmpty()) {
      stopSelf()
      return START_NOT_STICKY
    }
    if (active == this) return START_NOT_STICKY
    active = this
    val manager = getSystemService(NotificationManager::class.java)
    manager.createNotificationChannel(NotificationChannel(CHANNEL, "Share with TV", NotificationManager.IMPORTANCE_LOW))
    val stop = PendingIntent.getService(this, 1, Intent(this, PhoneShare::class.java).setAction(STOP), PendingIntent.FLAG_IMMUTABLE)
    val open = packageManager.getLaunchIntentForPackage(packageName)
    startForeground(6814, Notification.Builder(this, CHANNEL)
      .setSmallIcon(android.R.drawable.ic_media_play).setContentTitle("Flux · Share with TV")
      .setContentText("Sharing ${library.size} videos on Wi-Fi").setOngoing(true)
      .apply { if (open != null) setContentIntent(PendingIntent.getActivity(this@PhoneShare, 2, open, PendingIntent.FLAG_IMMUTABLE)) }
      .addAction(Notification.Action.Builder(null, "Stop", stop).build()).build())
    wifi = network.activeNetwork
    network.registerDefaultNetworkCallback(monitor)
    worker.execute {
      try {
        val net = requireNotNull(wifi)
        require(network.getNetworkCapabilities(net)?.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) == true)
        val host = network.getLinkProperties(net)?.linkAddresses?.map { it.address }
          ?.filterIsInstance<Inet4Address>()?.firstOrNull()?.hostAddress ?: error("No Wi-Fi address")
        val endpoint = Endpoint(host)
        endpoint.start()
        synchronized(this) {
          if (active !== this) endpoint.stop()
          else {
            server = endpoint
            nsd.registerService(NsdServiceInfo().apply {
              serviceName = "Flux on ${Build.MODEL}"
              serviceType = "_fluxphone._tcp."
              port = endpoint.listeningPort
              setAttribute("id", endpoint.pin)
            }, NsdManager.PROTOCOL_DNS_SD, this)
          }
        }
      } catch (_: Exception) { fail() }
    }
    return START_NOT_STICKY
  }

  private fun fail() {
    if (active === this) { error = "Could not share. Connect to Wi-Fi and try again."; stopSelf() }
  }
  override fun onRegistrationFailed(info: NsdServiceInfo, code: Int) = fail()
  override fun onUnregistrationFailed(info: NsdServiceInfo, code: Int) = Unit
  override fun onServiceRegistered(info: NsdServiceInfo) = Unit
  override fun onServiceUnregistered(info: NsdServiceInfo) = Unit

  @Synchronized override fun onDestroy() {
    if (active === this) { active = null; library = emptyList() }
    runCatching { network.unregisterNetworkCallback(monitor) }
    runCatching { nsd.unregisterService(this) }
    worker.execute { server?.stop() }
    worker.shutdown()
    super.onDestroy()
  }

  private inner class Endpoint(private val address: String) : NanoHTTPD(address, 0) {
    private val keys = PhoneKeys()
    val pin = digestHex(keys.certificate.encoded)
    private var pending = ""
    private var expires = 0L
    init {
      val ssl = SSLContext.getInstance("TLS")
      ssl.init(arrayOf<KeyManager>(keys), null, null)
      makeSecure(ssl.serverSocketFactory, null)
    }
    @Synchronized fun code() = if (SystemClock.elapsedRealtime() < expires) pairingCode(pin, pending) else ""
    @Synchronized fun approve(value: String) {
      if (value.isEmpty() || value != code()) return
      devices(this@PhoneShare).edit().putBoolean(digestHex(pending.toByteArray()), true).apply()
      pending = ""
      expires = 0
    }
    @Synchronized private fun request(token: String): Boolean {
      if (code().isEmpty()) {
        pending = token
        expires = SystemClock.elapsedRealtime() + 90_000
      }
      return pending == token
    }

    override fun serve(session: IHTTPSession): Response {
      fun reply(status: Response.Status, body: String = "") =
        newFixedLengthResponse(status, "application/json; charset=utf-8", body).apply { addHeader("Cache-Control", "no-store") }
      val token = session.headers["authorization"]?.removePrefix("Bearer ").orEmpty()
      if (active !== this@PhoneShare || session.method != Method.GET || !token.matches(Regex("[a-f0-9-]{36}")))
        return reply(Response.Status.FORBIDDEN)
      if (!devices(this@PhoneShare).contains(digestHex(token.toByteArray()))) {
        return if (session.uri == "/library" && request(token)) reply(Response.Status.ACCEPTED)
          else reply(Response.Status.FORBIDDEN)
      }
      val files = library
      if (session.uri == "/library") return reply(Response.Status.OK, JSONArray(files.map { it.name }).toString())
      val index = session.uri.removePrefix("/video/").toIntOrNull()
      val movie = index?.let { files.getOrNull(it) } ?: return reply(Response.Status.NOT_FOUND)
      return try {
        val mime = contentResolver.getType(movie.uri)?.takeIf { it.startsWith("video/") } ?: "application/octet-stream"
        CastFileServer(address, contentResolver, movie.uri, mime).stream(session)
      } catch (_: Exception) { reply(Response.Status.NOT_FOUND) }
    }
  }
}

// Only this installation's sharing identity is available to the TLS listener.
private class PhoneKeys : X509ExtendedKeyManager() {
  private val alias = "flux-phone-share"
  private val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
  init {
    if (!store.containsAlias(alias)) {
      val generator = KeyPairGenerator.getInstance("RSA", "AndroidKeyStore")
      generator.initialize(KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_SIGN)
        .setDigests(KeyProperties.DIGEST_SHA256, KeyProperties.DIGEST_SHA384, KeyProperties.DIGEST_SHA512)
        .setSignaturePaddings(KeyProperties.SIGNATURE_PADDING_RSA_PKCS1, KeyProperties.SIGNATURE_PADDING_RSA_PSS)
        .build())
      generator.generateKeyPair()
    }
  }
  val certificate = store.getCertificate(alias) as X509Certificate
  override fun getCertificateChain(name: String?) = arrayOf(certificate)
  override fun getPrivateKey(name: String?) = store.getKey(alias, null) as PrivateKey
  override fun getClientAliases(type: String?, issuers: Array<out Principal>?) = null
  override fun chooseClientAlias(types: Array<out String>?, issuers: Array<out Principal>?, socket: java.net.Socket?) = null
  override fun getServerAliases(type: String?, issuers: Array<out Principal>?) = if (type == "RSA") arrayOf(alias) else null
  override fun chooseServerAlias(type: String?, issuers: Array<out Principal>?, socket: java.net.Socket?) = if (type == "RSA") alias else null
}
