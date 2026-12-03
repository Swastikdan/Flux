package app.flux.tv

import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import app.flux.tv.core.AppMode
import app.flux.tv.core.Http
import app.flux.tv.core.Prefs
import app.flux.tv.core.ServerSession
import app.flux.tv.model.Catalog
import app.flux.tv.model.Home
import app.flux.tv.model.MergedCatalog
import app.flux.tv.model.Ref
import app.flux.tv.online.OnlineProgress
import app.flux.tv.online.TmdbCatalog
import app.flux.tv.server.ServerApi
import app.flux.tv.server.ServerCatalog

/** App-wide state: the chosen source mode, paired servers and the catalog that serves them. */
object Flux {
    lateinit var prefs: Prefs
        private set
    lateinit var onlineProgress: OnlineProgress
        private set

    var mode by mutableStateOf<AppMode?>(null)
        private set
    var servers by mutableStateOf<List<ServerSession>>(emptyList())
        private set
    var catalog by mutableStateOf<Catalog?>(null)
        private set

    /** Last Home payload, painted instantly when returning to Home. */
    var homeCache: Home? = null
    /** Set after playback so Home refreshes progress rows in the background. */
    var homeStale = false

    /** Server and Hybrid modes need at least one paired server. */
    val needsServer get() = mode != null && mode != AppMode.ONLINE && servers.isEmpty()

    fun init(context: Context) {
        prefs = Prefs(context)
        onlineProgress = OnlineProgress(context)
        Http.init(prefs)
        mode = prefs.mode
        servers = prefs.servers
        // A revoked token removes only the server that rejected it.
        ServerApi.onUnauthorized = { serverId -> servers.firstOrNull { it.serverId == serverId }?.let(::removeServer) }
        rebuild()
    }

    fun server(id: String) = servers.firstOrNull { it.serverId == id }

    fun chooseMode(value: AppMode?) {
        prefs.mode = value
        mode = value
        rebuild()
    }

    /** Pairing the same server again replaces its old token. */
    fun addServer(session: ServerSession) {
        save(servers.filter { it.serverId != session.serverId } + session)
    }

    fun removeServer(session: ServerSession) {
        save(servers.filter { it.serverId != session.serverId })
    }

    private fun save(list: List<ServerSession>) {
        prefs.servers = list
        servers = list
        rebuild()
    }

    private fun rebuild() {
        homeCache = null
        val list = servers
        Http.sessions(list)
        val online = { TmdbCatalog(onlineProgress) }
        val serverSources = list.map { session ->
            MergedCatalog.Source(ServerCatalog(session), session.name.takeIf { list.size > 1 }) { ref ->
                ref is Ref.Server && ref.server == session.serverId
            }
        }
        val sources = when (mode) {
            AppMode.ONLINE -> return run { catalog = online() }
            AppMode.SERVER -> serverSources
            AppMode.HYBRID -> serverSources + MergedCatalog.Source(online(), "Online") { it is Ref.Online }
            null -> emptyList()
        }
        catalog = when (sources.size) {
            0 -> null
            1 -> sources.single().catalog
            else -> MergedCatalog(sources)
        }
    }
}
