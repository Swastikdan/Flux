package expo.modules.fluxlan

import android.content.Context
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.os.Build
import androidx.annotation.RequiresApi
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.net.Inet4Address
import java.net.InetAddress
import java.util.concurrent.Executor

/**
 * Local-network support for Flux Server:
 * - discovery: the server advertises its LAN HTTPS listener as `_flux._tcp`
 *   with `id` (server id) and `tls` TXT records; found via the platform NSD
 *   service, so no multicast lock or extra permission;
 * - trust: the LAN listener's self-signed certificate is trusted app-wide once
 *   the user confirms its SHA-256 fingerprint (see [LanTrust]).
 */
class FluxLanModule : Module() {
  private var session: Browse? = null

  override fun definition() = ModuleDefinition {
    Name("FluxLan")
    Events("onServers")

    Function("trust") { fingerprint: String ->
      val context = appContext.reactContext
      if (context != null) LanTrust.trust(context, fingerprint)
    }

    AsyncFunction("certificate") { url: String ->
      LanTrust.peek(url)
    }

    Function("start") {
      val context = appContext.reactContext
      if (session == null && context != null) {
        session = Browse(context) { servers -> sendEvent("onServers", mapOf("servers" to servers)) }
          .also { it.start() }
      }
    }

    Function("stop") {
      session?.stop()
      session = null
    }

    OnDestroy {
      session?.stop()
      session = null
    }
  }
}

private class Browse(context: Context, private val publish: (List<Map<String, Any?>>) -> Unit) {
  private val nsd = context.getSystemService(Context.NSD_SERVICE) as NsdManager
  private val found = LinkedHashMap<String, Map<String, Any?>>()
  // Runs NSD callbacks on NSD's own thread; nothing to shut down, so late callbacks are safe.
  private val executor = Executor { it.run() }
  private val infoCallbacks = mutableListOf<NsdManager.ServiceInfoCallback>()
  private val pending = ArrayDeque<NsdServiceInfo>()
  private var resolving = false
  private var started = false

  private val listener = object : NsdManager.DiscoveryListener {
    override fun onStartDiscoveryFailed(type: String, error: Int) = Unit
    override fun onStopDiscoveryFailed(type: String, error: Int) = Unit
    override fun onDiscoveryStarted(type: String) = Unit
    override fun onDiscoveryStopped(type: String) = Unit

    override fun onServiceFound(info: NsdServiceInfo) {
      synchronized(found) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) watch(info)
        else { pending += info; resolveNext() }
      }
    }

    override fun onServiceLost(info: NsdServiceInfo) {
      synchronized(found) {
        if (found.remove(info.serviceName) != null) publish(found.values.toList())
      }
    }
  }

  fun start() {
    started = true
    nsd.discoverServices(SERVICE_TYPE, NsdManager.PROTOCOL_DNS_SD, listener)
  }

  fun stop() {
    if (!started) return
    started = false
    runCatching { nsd.stopServiceDiscovery(listener) }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
      infoCallbacks.forEach { runCatching { nsd.unregisterServiceInfoCallback(it) } }
    }
  }

  private fun accept(info: NsdServiceInfo, hosts: List<InetAddress>) {
    val host = hosts.firstOrNull { it is Inet4Address } ?: hosts.firstOrNull() ?: return
    if (info.attributes["tls"]?.decodeToString() == "0") return
    val ip = host.hostAddress ?: return
    val literal = if (host is Inet4Address) ip else "[${ip.substringBefore('%')}]"
    found[info.serviceName] = mapOf(
      "name" to info.serviceName.removePrefix("Flux on ").removeSuffix(".local"),
      "address" to "https://$literal:${info.port}",
      "serverId" to info.attributes["id"]?.decodeToString(),
    )
    publish(found.values.toList())
  }

  // Before Android 14 NSD resolves one service at a time.
  private fun resolveNext() {
    if (resolving || !started) return
    val next = pending.removeFirstOrNull() ?: return
    resolving = true
    @Suppress("DEPRECATION")
    nsd.resolveService(next, object : NsdManager.ResolveListener {
      override fun onResolveFailed(info: NsdServiceInfo, error: Int) {
        synchronized(found) { resolving = false; resolveNext() }
      }

      override fun onServiceResolved(info: NsdServiceInfo) {
        synchronized(found) {
          @Suppress("DEPRECATION")
          accept(info, listOfNotNull(info.host))
          resolving = false
          resolveNext()
        }
      }
    })
  }

  @RequiresApi(Build.VERSION_CODES.UPSIDE_DOWN_CAKE)
  private fun watch(info: NsdServiceInfo) {
    val callback = object : NsdManager.ServiceInfoCallback {
      override fun onServiceInfoCallbackRegistrationFailed(error: Int) = Unit
      override fun onServiceUpdated(updated: NsdServiceInfo) {
        synchronized(found) { accept(updated, updated.hostAddresses) }
      }
      override fun onServiceLost() = Unit
      override fun onServiceInfoCallbackUnregistered() = Unit
    }
    infoCallbacks += callback
    nsd.registerServiceInfoCallback(info, executor, callback)
  }

  private companion object {
    const val SERVICE_TYPE = "_flux._tcp"
  }
}
