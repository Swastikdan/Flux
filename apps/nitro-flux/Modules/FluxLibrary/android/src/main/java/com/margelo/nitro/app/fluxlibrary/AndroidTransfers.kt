package com.margelo.nitro.app.fluxlibrary

import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import com.margelo.nitro.core.Promise
import com.margelo.nitro.renderer.AndroidHost
import java.io.File
import java.net.URL
import java.security.DigestInputStream
import java.security.MessageDigest
import javax.net.ssl.HttpsURLConnection

internal object AndroidTransfers {
  private val context get() = AndroidHost.context

  fun installedBuild(): Double {
    val info = context.packageManager.getPackageInfo(context.packageName, 0)
    @Suppress("DEPRECATION")
    return (if (Build.VERSION.SDK_INT >= 28) info.longVersionCode else info.versionCode.toLong()).toDouble()
  }

  @Synchronized
  private fun downloadUpdate(url: String, sha256: String): File {
    require(sha256.matches(Regex("[a-f0-9]{64}")))
    var current = URL(url)
    require(current.protocol == "https" && current.host == "github.com" &&
      current.path.startsWith("/Swastikdan/Flux/releases/download/"))
    val directory = File(context.cacheDir, "updates").apply { mkdirs() }
    val apk = File(directory, "Flux-Beta-$sha256.apk")
    val temporary = File.createTempFile("update-", ".part", directory)
    try {
      repeat(6) {
        require(current.protocol == "https")
        val connection = current.openConnection() as HttpsURLConnection
        connection.instanceFollowRedirects = false
        connection.connectTimeout = 15_000
        connection.readTimeout = 30_000
        try {
          val status = connection.responseCode
          if (status in 300..399) {
            current = URL(current, connection.getHeaderField("Location") ?: error("Invalid update redirect."))
            return@repeat
          }
          check(status == 200) { "Update download failed (HTTP $status)." }
          val digest = MessageDigest.getInstance("SHA-256")
          DigestInputStream(connection.inputStream, digest).use { input ->
            temporary.outputStream().use { output -> input.copyTo(output) }
          }
          check(digest.digest().joinToString("") { "%02x".format(it) } == sha256) { "APK checksum verification failed." }
          val info = context.packageManager.getPackageArchiveInfo(temporary.path, 0)
          check(info?.packageName == context.packageName) { "This APK is not a Flux Beta update." }
          directory.listFiles()?.filter { it.extension == "apk" && it != apk }?.forEach { it.delete() }
          check(temporary.renameTo(apk)) { "Could not stage the update." }
          return apk
        } finally {
          connection.disconnect()
        }
      }
      error("The update was redirected too many times.")
    } finally {
      temporary.delete()
    }
  }

  fun installUpdate(url: String, sha256: String): Promise<String> = Promise.parallel {
    val activity = AndroidHost.activity
    if (!context.packageManager.canRequestPackageInstalls()) {
      activity.runOnUiThread {
        activity.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${context.packageName}")))
      }
      "permission"
    } else {
      val apk = downloadUpdate(url, sha256)
      val uri = FileProvider.getUriForFile(context, "${context.packageName}.updates", apk)
      activity.runOnUiThread {
        activity.startActivity(Intent(Intent.ACTION_VIEW).apply {
          setDataAndType(uri, "application/vnd.android.package-archive")
          addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        })
      }
      "installer"
    }
  }
}
