package app.flux.tv.core

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageInstaller
import android.os.Build
import androidx.compose.runtime.getValue
import androidx.core.content.ContextCompat
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import app.flux.tv.BuildConfig
import java.io.File
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.Request
import org.json.JSONObject

/**
 * Sideloaded TVs have no store, so Flux updates itself like the mobile app:
 * read the `tv-update.json` release asset (not the rate-limited GitHub API),
 * download a newer APK in the background, then hand it to the system installer,
 * which asks the viewer to confirm.
 */
object Updater {
    data class Release(val version: String, val code: Int, val url: String, val sha256: String)

    sealed interface State {
        data object Idle : State
        data object Checking : State
        data object UpToDate : State
        data class Downloading(val release: Release, val percent: Int) : State
        data class Ready(val release: Release, val apk: File) : State
        data class Failed(val message: String) : State
    }

    var state by mutableStateOf<State>(State.Idle)
        private set

    val ready get() = state as? State.Ready

    private val client by lazy { Http.client.newBuilder().followSslRedirects(false).build() }
    private const val MANIFEST = "https://github.com/Swastikdan/Flux/releases/download/tv-latest/tv-update.json"
    private const val INTERVAL = 6 * 60 * 60_000L
    private const val ACTION = "app.flux.tv.INSTALL_STATUS"

    /** Startup check, at most every few hours. */
    suspend fun checkInBackground(context: Context, prefs: Prefs) {
        if (System.currentTimeMillis() - prefs.lastUpdateCheck < INTERVAL) return
        check(context, prefs)
    }

    suspend fun check(context: Context, prefs: Prefs) {
        if (state is State.Checking || state is State.Downloading) return
        state = State.Checking
        state = try {
            val release = latest()
            prefs.lastUpdateCheck = System.currentTimeMillis()
            if (release == null || release.code <= BuildConfig.VERSION_CODE) State.UpToDate
            else download(context, release)
        } catch (cancelled: kotlinx.coroutines.CancellationException) {
            state = State.Idle
            throw cancelled
        } catch (failure: Exception) {
            State.Failed(failure.message ?: "Could not check for updates.")
        }
    }

    private fun sha256(file: File): String {
        val digest = java.security.MessageDigest.getInstance("SHA-256")
        file.inputStream().use { input ->
            val buf = ByteArray(64 * 1024)
            while (true) {
                val read = input.read(buf)
                if (read < 0) break
                digest.update(buf, 0, read)
            }
        }
        return digest.digest().joinToString("") { "%02x".format(it) }
    }

    private suspend fun latest(): Release? = withContext(Dispatchers.IO) {
        val request = Request.Builder().url(MANIFEST).header("Cache-Control", "no-cache").build()
        client.newCall(request).execute().use { response ->
            if (response.code == 404) return@withContext null
            if (!response.isSuccessful) throw IllegalStateException("Could not check for updates (error ${response.code}). Try again later.")
            val json = JSONObject(response.body.string())
            val version = json.getString("latestVersion")
            val apk = json.optString("apkName").ifEmpty { "Flux-tv-$version.apk" }
            val url = json.optString("url").ifEmpty { "https://github.com/Swastikdan/Flux/releases/download/tv-v$version/$apk" }
            require(url.startsWith("https://")) { "The update link is not secure. Update canceled." }
            Release(
                version = version,
                code = json.getInt("versionCode"),
                url = url,
                sha256 = json.optString("sha256").trim().lowercase(),
            )
        }
    }

    private suspend fun download(context: Context, release: Release): State = withContext(Dispatchers.IO) {
        require(release.url.startsWith("https://")) { "The update link is not secure. Update canceled." }
        require(release.sha256.matches(Regex("[0-9a-f]{64}"))) { "The update details are incomplete or damaged. Cannot install." }
        val dir = File(context.cacheDir, "updates").apply { mkdirs() }
        val apk = File(dir, "flux-tv-${release.code}.apk")
        dir.listFiles()?.filter { it != apk }?.forEach { it.delete() }
        if (apk.isFile && apk.length() > 0) {
            if (sha256(apk) == release.sha256) {
                return@withContext State.Ready(release, apk)
            }
            apk.delete()
        }
        val partial = File(dir, "${apk.name}.part")
        client.newCall(Request.Builder().url(release.url).build()).execute().use { response ->
            if (!response.isSuccessful) throw IllegalStateException("Could not download the update (error ${response.code}). Try again later.")
            if (!response.request.url.isHttps) throw IllegalStateException("The update download link is not secure. Update canceled.")
            val body = response.body
            val total = body.contentLength()
            body.byteStream().use { input ->
                partial.outputStream().use { output ->
                    val buffer = ByteArray(64 * 1024)
                    var done = 0L
                    var shown = -1
                    while (true) {
                        val read = input.read(buffer)
                        if (read < 0) break
                        output.write(buffer, 0, read)
                        done += read
                        val percent = if (total > 0) (done * 100 / total).toInt() else 0
                        if (percent != shown) {
                            shown = percent
                            withContext(Dispatchers.Main) { state = State.Downloading(release, percent) }
                        }
                    }
                }
            }
        }
        if (sha256(partial) != release.sha256) {
            partial.delete()
            throw IllegalStateException("The update download was damaged and removed. Try again.")
        }
        check(partial.renameTo(apk)) { "Could not save the downloaded update." }
        State.Ready(release, apk)
    }

    /** Streams the APK into a PackageInstaller session off the main thread. */
    fun install(context: Context) {
        val ready = ready ?: return
        val app = context.applicationContext
        Thread {
            runCatching {
                check(sha256(ready.apk) == ready.release.sha256) { "The downloaded update file changed. Download it again." }
                val installer = app.packageManager.packageInstaller
                val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL)
                    .apply { setAppPackageName(app.packageName) }
                val id = installer.createSession(params)
                installer.openSession(id).use { session ->
                    ready.apk.inputStream().use { input ->
                        session.openWrite("flux-tv.apk", 0, ready.apk.length()).use { output ->
                            input.copyTo(output)
                            session.fsync(output)
                        }
                    }
                    listen(app)
                    val flags = PendingIntent.FLAG_UPDATE_CURRENT or
                        (if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0)
                    val intent = PendingIntent.getBroadcast(app, id, Intent(ACTION).setPackage(app.packageName), flags)
                    session.commit(intent.intentSender)
                }
            }.onFailure { error ->
                android.os.Handler(android.os.Looper.getMainLooper()).post {
                    state = State.Failed(error.message ?: "Could not start the installer.")
                }
            }
        }.start()
    }

    private var listening = false

    private fun listen(app: Context) {
        if (listening) return
        listening = true
        val receiver = object : BroadcastReceiver() {
            override fun onReceive(context: Context, intent: Intent) {
                when (intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)) {
                    PackageInstaller.STATUS_PENDING_USER_ACTION -> {
                        @Suppress("DEPRECATION")
                        val confirm = intent.getParcelableExtra<Intent>(Intent.EXTRA_INTENT) ?: return
                        context.startActivity(confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                    }
                    PackageInstaller.STATUS_SUCCESS -> Unit
                    PackageInstaller.STATUS_FAILURE_ABORTED -> Unit
                    else -> state = State.Failed(
                        intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE) ?: "The update could not be installed.",
                    )
                }
            }
        }
        ContextCompat.registerReceiver(app, receiver, IntentFilter(ACTION), ContextCompat.RECEIVER_NOT_EXPORTED)
    }
}
