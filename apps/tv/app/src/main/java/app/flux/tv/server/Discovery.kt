package app.flux.tv.server

import android.content.Context
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.os.Build
import androidx.annotation.RequiresApi
import java.net.Inet4Address
import java.net.InetAddress
import java.util.concurrent.Executor
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.flow.conflate

/** A Flux Server advertising its LAN HTTPS listener over Bonjour (`_flux._tcp`). */
data class FoundServer(val name: String, val address: String, val serverId: String?)

/**
 * Browses the local network with the platform's NSD service, so no multicast
 * lock or extra permission is needed. Discovery stops when the collector leaves.
 */
fun discoverServers(context: Context, serviceType: String = SERVICE_TYPE): Flow<List<FoundServer>> = callbackFlow {
    val nsd = context.getSystemService(Context.NSD_SERVICE) as NsdManager
    val found = LinkedHashMap<String, FoundServer>()
    // Runs NSD callbacks on NSD's own thread; nothing to shut down, so late callbacks are safe.
    val executor = Executor { it.run() }
    val infoCallbacks = mutableListOf<NsdManager.ServiceInfoCallback>()
    val pending = ArrayDeque<NsdServiceInfo>()
    var resolving = false
    var closed = false

    fun publish() { trySend(found.values.toList()) }

    fun accept(info: NsdServiceInfo, hosts: List<InetAddress>) {
        val host = hosts.firstOrNull { it is Inet4Address } ?: hosts.firstOrNull() ?: return
        if (info.attributes["tls"]?.decodeToString() == "0") return
        val ip = host.hostAddress ?: return
        val literal = if (host is Inet4Address) ip else "[${ip.substringBefore('%')}]"
        found[info.serviceName] = FoundServer(
            name = info.serviceName.removePrefix("Flux on ").removeSuffix(".local"),
            address = "https://$literal:${info.port}",
            serverId = info.attributes["id"]?.decodeToString(),
        )
        publish()
    }

    // Before Android 14 NSD resolves one service at a time.
    fun resolveNext() {
        if (closed || resolving) return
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
    fun watch(info: NsdServiceInfo) {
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

    val listener = object : NsdManager.DiscoveryListener {
        override fun onStartDiscoveryFailed(type: String, error: Int) { close() }
        override fun onStopDiscoveryFailed(type: String, error: Int) = Unit
        override fun onDiscoveryStarted(type: String) = Unit
        override fun onDiscoveryStopped(type: String) = Unit

        override fun onServiceFound(info: NsdServiceInfo) {
            synchronized(found) {
                if (closed) return
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) watch(info)
                else { pending += info; resolveNext() }
            }
        }

        override fun onServiceLost(info: NsdServiceInfo) {
            synchronized(found) { if (found.remove(info.serviceName) != null) publish() }
        }
    }

    publish()
    nsd.discoverServices(serviceType, NsdManager.PROTOCOL_DNS_SD, listener)
    awaitClose {
        val registered = synchronized(found) {
            closed = true
            pending.clear()
            infoCallbacks.toList().also { infoCallbacks.clear() }
        }
        runCatching { nsd.stopServiceDiscovery(listener) }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            registered.forEach { runCatching { nsd.unregisterServiceInfoCallback(it) } }
        }
    }
}.conflate()

private const val SERVICE_TYPE = "_flux._tcp"
