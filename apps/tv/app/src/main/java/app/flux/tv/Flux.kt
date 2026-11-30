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
import app.flux.tv.online.OnlineProgress
import app.flux.tv.online.TmdbCatalog
import app.flux.tv.server.ServerApi
import app.flux.tv.server.ServerCatalog

/** App-wide state: the chosen source and the catalog that serves it. */
object Flux {
    lateinit var prefs: Prefs
        private set
    lateinit var onlineProgress: OnlineProgress
        private set

    var mode by mutableStateOf<AppMode?>(null)
        private set
    var session by mutableStateOf<ServerSession?>(null)
        private set
    var catalog by mutableStateOf<Catalog?>(null)
        private set

    /** Last Home payload, painted instantly when returning to Home. */
    var homeCache: Home? = null
    /** Set after playback so Home refreshes progress rows in the background. */
    var homeStale = false

    fun init(context: Context) {
        prefs = Prefs(context)
        onlineProgress = OnlineProgress(context)
        Http.init(prefs)
        ServerApi.onUnauthorized = { signOut() }
        mode = prefs.mode
        session = prefs.session
        rebuild()
    }

    fun useOnline() {
        prefs.mode = AppMode.ONLINE
        mode = AppMode.ONLINE
        rebuild()
    }

    fun useServer(session: ServerSession?) {
        prefs.mode = AppMode.SERVER
        mode = AppMode.SERVER
        if (session != null) {
            prefs.session = session
            this.session = session
        }
        rebuild()
    }

    fun signOut() {
        prefs.session = null
        session = null
        rebuild()
    }

    fun resetMode() {
        prefs.mode = null
        mode = null
        rebuild()
    }

    private fun rebuild() {
        homeCache = null
        val current = session
        Http.session(current)
        catalog = when (mode) {
            AppMode.ONLINE -> TmdbCatalog(onlineProgress)
            AppMode.SERVER -> current?.let(::ServerCatalog)
            null -> null
        }
    }
}
