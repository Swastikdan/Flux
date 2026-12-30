package com.example.fluxnitro

import android.content.Context
import android.content.pm.PackageManager
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Base64
import android.util.Log
import com.margelo.nitro.app.fluxstorage.HybridFluxStorage
import java.io.File
import java.lang.ref.WeakReference
import java.net.URL
import java.security.MessageDigest
import java.security.PublicKey
import java.security.Signature
import java.security.cert.CertificateFactory
import javax.net.ssl.HttpsURLConnection
import kotlin.concurrent.thread

/** Only the release runtime calls this hook. Never swap code in a live session. */
internal object PhoneUpdates {
  private const val releases = "https://github.com/Swastikdan/Flux/releases"
  private const val limit = 16 * 1024 * 1024
  private var session: Session? = null
  private var screen = WeakReference<MainActivity>(null)
  private val main = Handler(Looper.getMainLooper())

  private data class Update(val native: Int, val apkVersion: String, val build: Int,
                            val version: String, val hash: String, val minimum: Int,
                            val apkHash: String, val apkNotes: String, val notes: String)

  private fun verify(bytes: ByteArray, key: PublicKey): Update {
    require(bytes.size <= 4096)
    val lines = bytes.toString(Charsets.UTF_8).trimEnd().split('\n')
    require(lines.size == 2)
    val verifier = Signature.getInstance(if (key.algorithm == "RSA") "SHA256withRSA" else "SHA256withECDSA")
    verifier.initVerify(key)
    verifier.update((lines[0] + "\n").toByteArray())
    require(verifier.verify(Base64.decode(lines[1], Base64.DEFAULT)))
    val f = lines[0].split('|')
    val version = Regex("""[0-9]+\.[0-9]+\.[0-9]+""")
    require(f.size == 7 && f[0] == "flux-android-v1" && f[2].matches(version) && f[4].matches(version))
    val policy = f[5].split(':')
    require(policy.size == 6 && policy[5] == (if (BuildConfig.BETA_UPDATES) "beta" else "stable"))
    require(policy[2].matches(Regex("[0-9a-f]{64}")))
    fun notes(value: String) = Base64.decode(value, Base64.DEFAULT).toString(Charsets.UTF_8).trim()
    val update = Update(f[1].toInt(), f[2], f[3].toInt(), f[4], f[6],
      policy[1].toInt(), policy[2], notes(policy[3]), notes(policy[4]))
    require(update.minimum in 0..update.native)
    require(update.native > 0 && update.build >= update.native)
    return update
  }

  private fun matches(file: File, update: Update): Boolean {
    if (file.length() !in 1L..limit.toLong()) return false
    val digest = MessageDigest.getInstance("SHA-256")
    file.inputStream().buffered().use { input ->
      val buffer = ByteArray(65536)
      while (true) {
        val n = input.read(buffer)
        if (n < 0) break
        digest.update(buffer, 0, n)
      }
    }
    return digest.digest().joinToString("") { "%02x".format(it) } == update.hash
  }

  // A resumed transfer must start at exactly the requested byte. A full
  // response replaces the partial file. Neither path skips final verification.
  private fun download(path: String, max: Int, file: File? = null): ByteArray {
    val connection = URL("$releases/download/$path").openConnection() as HttpsURLConnection
    val offset = file?.length()?.takeIf { it in 1L until max.toLong() } ?: 0L
    try {
      connection.connectTimeout = 10000
      connection.readTimeout = 15000
      connection.useCaches = false
      connection.setRequestProperty("Accept-Encoding", "identity")
      if (offset > 0) connection.setRequestProperty("Range", "bytes=$offset-")
      val status = connection.responseCode
      val append = status == 206 && offset > 0 &&
        connection.getHeaderField("Content-Range")?.startsWith("bytes $offset-") == true
      if (status == 416) file?.delete()
      require(status == 200 || append)
      var size = if (append) offset else 0L
      require(connection.contentLengthLong <= max - size)
      val memory = java.io.ByteArrayOutputStream()
      connection.inputStream.use { input ->
        val sink: java.io.OutputStream = if (file == null) memory else java.io.FileOutputStream(file, append)
        sink.use {
          val buffer = ByteArray(32768)
          while (true) {
            val count = input.read(buffer)
            if (count < 0) break
            size += count
            require(size <= max)
            sink.write(buffer, 0, count)
          }
        }
      }
      return memory.toByteArray()
    } finally {
      connection.disconnect()
    }
  }

  fun foreground(activity: MainActivity, reopened: Boolean = false) {
    screen = WeakReference(activity)
    val updater = session
    if (reopened && updater != null && updater.canRestart()) {
      val blocked =
        HybridFluxStorage.closePreview != null ||
          activity.activeVideoViews > 0 ||
          activity.isInPictureInPictureMode ||
          activity.isFinishing ||
          activity.isDestroyed
      if (!blocked) {
        activity.restartForUpdate()
        return
      }
    }
    updater?.refresh()
  }

  fun background(activity: MainActivity) {
    if (screen.get() === activity) screen.clear()
  }

  fun start(activity: MainActivity): String? {
    val app = activity.applicationContext
    if (app.packageName != "app.flux.local") return null
    return runCatching {
      val current = session ?: Session(app).also { updater ->
        session = updater
        HybridFluxStorage.onCheckUiUpdate = { main.post { updater.refresh(manual = true) } }
        HybridFluxStorage.onConfirmUiUpdate = { updater.confirm() }
        HybridFluxStorage.onRestartForUpdate = { automatic ->
          // Unwind the JS callback before Nitro closes its runtime.
          main.post {
            val host = screen.get() ?: return@post
            if (host.hasWindowFocus() && !host.isFinishing && !host.isDestroyed &&
                HybridFluxStorage.closePreview == null && host.activeVideoViews == 0 &&
                !host.isInPictureInPictureMode && (!automatic || host.idleForUpdate()) &&
                updater.canRestart()) {
              host.restartForUpdate()
            }
          }
        }
      }
      current.begin()
    }.getOrElse {
      Log.w("Flux", "Using embedded bundle", it)
      null
    }
  }

  // Activation and UI state are main-thread only. Network and staging run on one worker.
  @Suppress("DEPRECATION")
  private class Session(app: Context) {
    private val info = app.packageManager.getPackageInfo(app.packageName, PackageManager.GET_SIGNATURES)
    private val native = info.versionCode
    private val key = CertificateFactory.getInstance("X.509")
      .generateCertificate(requireNotNull(info.signatures).single().toByteArray().inputStream()).publicKey
    private val channel = if (BuildConfig.BETA_UPDATES) "android-beta" else "android-latest"
    private val state = app.getSharedPreferences("flux.ota.$native.$channel", Context.MODE_PRIVATE)
    private val dir = File(app.noBackupFilesDir, "updates/$channel").apply { mkdirs() }
    private var current = native
    private var trial = false
    private var checking = false
    private var lastCheck: Long? = null
    private var notice = ""
    private var latest = runCatching {
      state.getString("signed", null)?.let { verify(it.toByteArray(), key) }
    }.getOrNull()
    private val newerApk get() = latest?.takeIf { it.native > native }

    private fun bundle(id: Int) = File(dir, "$id.js")
    private fun manifest(id: Int) = File(dir, "$id.txt")
    private fun pending() = state.getInt("pending", 0)
    private fun valid(id: Int): Boolean = id > native && runCatching {
      val update = verify(manifest(id).readBytes(), key)
      update.native == native && update.build == id && matches(bundle(id), update)
    }.getOrDefault(false)

    fun canRestart() = !trial && !checking && pending() > current && newerApk == null

    private fun publish() {
      val apk = newerApk
      val details = org.json.JSONObject()
        .put("apkBuild", apk?.native).put("apkHash", apk?.apkHash)
        .put("required", (apk?.minimum ?: 0) > native)
        .put("notes", apk?.apkNotes ?: latest?.notes)
        .put("version", latest?.version)
      HybridFluxStorage.publishUiUpdate(
        current, checking, canRestart(), newerApk?.apkVersion,
        pending(), notice, state.getInt("attempt", 0) > current, details
      )
    }

    fun begin(): String? {
      // A newly created runtime consumes a trial before evaluation. A resume never calls begin().
      val active = state.getInt("active", native)
      val next = pending()
      val usable = next > active && valid(next)
      if (next != 0 && !usable) state.edit().remove("pending").commit()
      trial = usable &&
        state.edit().remove("pending").putInt("attempt", next).commit()
      current = if (trial) next else if (valid(active)) active else native
      notice = ""
      publish()
      refresh()
      return if (current == native) null else bundle(current).absolutePath
    }

    fun confirm() {
      if (trial && state.edit().putInt("active", current).remove("attempt").commit()) {
        trial = false
        publish()
      }
    }

    fun refresh(manual: Boolean = false) {
      val now = SystemClock.elapsedRealtime()
      if (checking || (!manual && lastCheck?.let { now - it < 60_000L } == true)) return
      lastCheck = now
      checking = true
      notice = ""
      publish()
      val seen = latest?.build ?: native
      val floor = maxOf(current, state.getInt("attempt", 0), pending())
      val keep = setOf(current, state.getInt("active", native), pending())
      thread(name = "Flux updates", isDaemon = true) {
        val result = runCatching {
          val bytes = download("$channel/phone.txt", 4096)
          val update = verify(bytes, key)
          require(update.build >= seen && update.native >= native)
          val retained = keep + update.build
          dir.listFiles()?.filter { it.nameWithoutExtension.toIntOrNull() !in retained }?.forEach { it.delete() }
          if (update.native == native && update.build > floor) {
            val file = bundle(update.build)
            if (!matches(file, update)) {
              download("v${update.version}-build.${update.build}/Flux-Android.js", limit, file)
              if (!matches(file, update)) {
                file.delete()
                error("Invalid UI bundle")
              }
            }
            manifest(update.build).writeBytes(bytes)
            // Commit last so a killed or failed download cannot replace a usable update.
            check(state.edit().putInt("pending", update.build).commit())
          }
          check(state.edit().putString("signed", bytes.toString(Charsets.UTF_8)).commit())
          update
        }
        main.post {
          checking = false
          result.onSuccess { update ->
            latest = update
            if (manual && update.native == native && update.build == current) notice = "current"
          }.onFailure {
            Log.w("Flux", "Update deferred", it)
            notice = "failed"
          }
          publish()
        }
      }
    }
  }
}
