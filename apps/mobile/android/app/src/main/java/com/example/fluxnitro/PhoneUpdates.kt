package com.example.fluxnitro

import android.app.AlertDialog
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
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
                            val version: String, val hash: String)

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
    val update = Update(f[1].toInt(), f[2], f[3].toInt(), f[4], f[6])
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

  private fun download(path: String, max: Int, output: java.io.OutputStream) {
    val connection = URL("$releases/download/$path").openConnection() as HttpsURLConnection
    try {
      connection.connectTimeout = 10000
      connection.readTimeout = 15000
      connection.useCaches = false
      require(connection.responseCode == 200 && connection.contentLengthLong <= max)
      connection.inputStream.use { input ->
        val buffer = ByteArray(32768)
        var size = 0
        while (true) {
          val count = input.read(buffer)
          if (count < 0) break
          size += count
          require(size <= max)
          output.write(buffer, 0, count)
        }
      }
    } finally {
      connection.disconnect()
    }
  }

  fun foreground(activity: MainActivity) {
    screen = WeakReference(activity)
    session?.refresh()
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
        HybridFluxStorage.onRestartForUpdate = {
          // Unwind the JS callback before Nitro closes its runtime.
          main.post {
            val host = screen.get() ?: return@post
            if (host.hasWindowFocus() && !host.isFinishing && !host.isDestroyed && updater.canRestart()) {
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
    private val state = app.getSharedPreferences("flux.ota.$native", Context.MODE_PRIVATE)
    private val dir = File(app.noBackupFilesDir, "updates").apply { mkdirs() }
    private var current = native
    private var trial = false
    private var checking = false
    private var lastCheck: Long? = null
    private var notice = ""
    private var newerApk: Update? = null
    private var confirmed = false

    private fun bundle(id: Int) = File(dir, "$id.js")
    private fun manifest(id: Int) = File(dir, "$id.txt")
    private fun pending() = state.getInt("pending", 0)
    private fun valid(id: Int): Boolean = id > native && runCatching {
      val update = verify(manifest(id).readBytes(), key)
      update.native == native && update.build == id && matches(bundle(id), update)
    }.getOrDefault(false)

    fun canRestart() = !trial && !checking && pending() > current && newerApk == null

    private fun publish() {
      val status = when {
        checking -> "Checking UI updates…"
        newerApk != null -> "APK ${newerApk?.apkVersion} available"
        pending() > current -> "UI build ${pending()} ready"
        notice.isNotEmpty() -> notice
        state.getInt("attempt", 0) > current -> "Restored UI build $current"
        else -> "UI build $current"
      }
      HybridFluxStorage.publishUiUpdate(current, status, checking, canRestart())
    }

    fun begin(): String? {
      // A newly created runtime consumes a trial before evaluation. A resume never calls begin().
      val active = state.getInt("active", native)
      val next = pending()
      confirmed = false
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
      confirmed = true
      newerApk?.let { prompt(it) }
    }

    fun refresh(manual: Boolean = false) {
      val now = SystemClock.elapsedRealtime()
      if (checking || (!manual && lastCheck?.let { now - it < 60_000L } == true)) return
      val initial = lastCheck == null
      lastCheck = now
      checking = true
      notice = ""
      publish()
      val floor = maxOf(current, state.getInt("attempt", 0), pending())
      val keep = setOf(current, state.getInt("active", native), pending())
      thread(name = "Flux updates", isDaemon = true) {
        val result = runCatching {
          dir.listFiles()?.filter { it.nameWithoutExtension.toIntOrNull() !in keep }?.forEach { it.delete() }
          val bytes = java.io.ByteArrayOutputStream().also {
            download("android-latest/phone.txt", 4096, it)
          }.toByteArray()
          val update = verify(bytes, key)
          if (update.native == native && update.build > floor) {
            val file = bundle(update.build)
            file.outputStream().use {
              download("v${update.version}-build.${update.build}/Flux-Android.js", limit, it)
            }
            require(matches(file, update))
            manifest(update.build).writeBytes(bytes)
            // Commit last so a killed or failed download cannot replace a usable update.
            check(state.edit().putInt("pending", update.build).commit())
          }
          update
        }
        main.post {
          checking = false
          result.onSuccess { update ->
            newerApk = update.takeIf { it.native > native }
            if (initial && confirmed && update.native > native) prompt(update)
            if (manual && update.native == native && update.build == current) notice = "UI is up to date"
          }.onFailure {
            Log.w("Flux", "Update deferred", it)
            notice = "Could not check UI updates"
          }
          publish()
        }
      }
    }

    private fun prompt(update: Update) {
      val host = screen.get() ?: return
      if (host.isFinishing || host.isDestroyed || !host.hasWindowFocus() ||
          state.getInt("prompt", 0) >= update.native) return
      AlertDialog.Builder(host).setTitle("Update Flux to ${update.apkVersion}?")
        .setMessage("This version needs a new Android app install.")
        .setNegativeButton("Later", null)
        .setPositiveButton("Download APK") { _, _ ->
          val url = "$releases/download/v${update.apkVersion}-build.${update.native}/Flux-Android-${update.apkVersion}.apk"
          runCatching { host.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) }
        }.show()
      state.edit().putInt("prompt", update.native).apply()
    }
  }
}
