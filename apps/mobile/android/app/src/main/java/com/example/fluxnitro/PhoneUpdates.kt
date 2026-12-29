package com.example.fluxnitro

import android.app.Activity
import android.app.AlertDialog
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.util.Base64
import android.util.Log
import org.json.JSONObject
import java.io.File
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
  private var started = false
  private var selected: String? = null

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

  @Suppress("DEPRECATION")
  fun start(activity: Activity): String? {
    if (started) return selected
    started = true
    val app = activity.applicationContext
    if (app.packageName != "app.flux.local") return null
    return runCatching {
      val info = app.packageManager.getPackageInfo(app.packageName, PackageManager.GET_SIGNATURES)
      val cert = requireNotNull(info.signatures).single().toByteArray()
      val key = CertificateFactory.getInstance("X.509").generateCertificate(cert.inputStream()).publicKey
      val native = info.versionCode
      val prefs = app.getSharedPreferences("flux.preferences", Context.MODE_PRIVATE)
      val state = app.getSharedPreferences("flux.ota.$native", Context.MODE_PRIVATE)
      val dir = File(app.noBackupFilesDir, "updates").apply { mkdirs() }
      fun bundle(id: Int) = File(dir, "$id.js")
      fun manifest(id: Int) = File(dir, "$id.txt")
      fun enabled() = runCatching {
        JSONObject(prefs.getString("flux.preferences.v1", null) ?: "{}").optBoolean("uiUpdates", true)
      }.getOrDefault(false)
      fun status(value: String) = prefs.edit().putString("flux.ota.status", value).apply()
      fun valid(id: Int): Boolean = id > native && runCatching {
        val update = verify(manifest(id).readBytes(), key)
        update.native == native && update.build == id && matches(bundle(id), update)
      }.getOrDefault(false)

      // A trial consumes its pending marker before evaluation. If React never
      // confirms this launch, the previous confirmed build remains active.
      val active = state.getInt("active", native)
      val pending = state.getInt("pending", 0)
      val trial = enabled() && valid(pending) && pending > active &&
        state.edit().remove("pending").putInt("attempt", pending).commit()
      val current = if (trial) pending else if (valid(active)) active else native
      selected = if (current == native) null else bundle(current).absolutePath
      val failed = !trial && state.getInt("attempt", 0) > current
      status(if (failed) "Restored build $current" else "Build $current")
      prefs.edit().remove("flux.ota.ready").commit()
      val screen = java.lang.ref.WeakReference(activity)
      thread(name = "Flux updates", isDaemon = true) {
        runCatching {
          repeat(60) {
            Thread.sleep(500)
            if (prefs.getString("flux.ota.ready", null) == "yes") {
              if (trial) check(state.edit().putInt("active", current).remove("attempt").commit())
              dir.listFiles()?.filter { it.nameWithoutExtension.toIntOrNull() !in listOf(current, pending) }
                ?.forEach { it.delete() }
              if (!enabled()) return@thread
              val bytes = java.io.ByteArrayOutputStream().also { download("android-latest/phone.txt", 4096, it) }.toByteArray()
              val update = verify(bytes, key)
              if (update.native > native) {
                status("APK ${update.apkVersion} available")
                val host = screen.get() ?: return@thread
                host.runOnUiThread {
                  if (!host.isFinishing && !host.isDestroyed && host.hasWindowFocus() &&
                      state.getInt("prompt", 0) < update.native) {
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
              } else if (update.native == native && update.build > maxOf(current, state.getInt("attempt", 0))) {
                val file = bundle(update.build)
                file.outputStream().use { download("v${update.version}-build.${update.build}/Flux-Android.js", limit, it) }
                require(matches(file, update))
                manifest(update.build).writeBytes(bytes)
                check(state.edit().putInt("pending", update.build).commit())
                status("Build ${update.build} ready on restart")
              }
              return@thread
            }
          }
        }.onFailure { Log.w("Flux", "Update deferred", it) }
      }
      selected
    }.getOrElse {
      Log.w("Flux", "Using embedded bundle", it)
      selected = null
      null
    }
  }
}
