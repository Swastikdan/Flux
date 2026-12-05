package com.margelo.nitro.app.fluxlibrary

import android.app.DownloadManager
import android.text.InputType
import android.widget.EditText
import android.widget.LinearLayout
import androidx.appcompat.app.AlertDialog
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.DocumentsContract
import android.provider.Settings
import androidx.core.content.FileProvider
import com.margelo.nitro.core.Promise
import com.margelo.nitro.renderer.AndroidHost
import java.io.File
import java.net.URL
import java.security.DigestInputStream
import java.security.MessageDigest
import javax.net.ssl.HttpsURLConnection
import org.json.JSONObject

internal object AndroidTransfers {
  private val context get() = AndroidHost.context
  private val manager get() = context.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
  private val resolver get() = context.contentResolver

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

  fun movyCredentials(): Promise<String> {
    val promise = Promise<String>()
    val activity = AndroidHost.activity
    activity.runOnUiThread {
      val fields = LinearLayout(activity).apply {
        orientation = LinearLayout.VERTICAL
        val padding = (24 * resources.displayMetrics.density).toInt()
        setPadding(padding, 0, padding, 0)
      }
      fun field(label: String, flags: Int, autofill: String): EditText =
        EditText(activity).apply {
          hint = label
          inputType = InputType.TYPE_CLASS_TEXT or flags
          setSingleLine()
          if (flags == InputType.TYPE_TEXT_VARIATION_PASSWORD) {
            transformationMethod = android.text.method.PasswordTransformationMethod.getInstance()
          }
          setAutofillHints(autofill)
          fields.addView(this)
        }
      val user = field("Username", InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD, "username")
      val password = field("Password", InputType.TYPE_TEXT_VARIATION_PASSWORD, "password")
      val dialog = AlertDialog.Builder(activity)
        .setTitle("Sign in to Movy")
        .setView(fields)
        .setNegativeButton("Cancel") { _, _ -> promise.resolve("") }
        .setPositiveButton("Sign in", null)
        .setOnCancelListener { promise.resolve("") }
        .create()
      dialog.setOnShowListener {
        dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
          val name = user.text.toString().trim()
          if (name.isBlank()) { user.error = "Enter a username"; return@setOnClickListener }
          if (password.text.isNullOrEmpty()) { password.error = "Enter a password"; return@setOnClickListener }
          promise.resolve(JSONObject().put("username", name).put("password", password.text.toString()).toString())
          password.text.clear()
          dialog.dismiss()
        }
      }
      dialog.show()
    }
    return promise
  }

  fun checkDownloadFolder(folderUri: String): String {
    val folder = Uri.parse(folderUri)
    check(resolver.persistedUriPermissions.any { it.uri == folder && it.isWritePermission }) {
      "This folder does not grant write access. Choose another folder."
    }
    val root = DocumentsContract.buildDocumentUriUsingTree(folder, DocumentsContract.getTreeDocumentId(folder))
    val flags = resolver.query(root, arrayOf(DocumentsContract.Document.COLUMN_FLAGS), null, null, null)?.use {
      if (it.moveToFirst()) it.getInt(0) else 0
    } ?: 0
    check(flags and DocumentsContract.Document.FLAG_DIR_SUPPORTS_CREATE != 0) { "This folder does not support file creation." }
    return folderUri
  }

  fun enqueueVideo(url: String, name: String, wifiOnly: Boolean): String {
    val uri = Uri.parse(url)
    require(uri.scheme == "https" && !uri.host.isNullOrBlank() && uri.userInfo == null)
    val request = DownloadManager.Request(uri)
      .setTitle(name)
      .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE)
      .setDestinationInExternalFilesDir(context, "transfers", "${java.util.UUID.randomUUID()}.part")
    if (wifiOnly) {
      request.setAllowedNetworkTypes(DownloadManager.Request.NETWORK_WIFI)
      request.setAllowedOverMetered(false)
      request.setAllowedOverRoaming(false)
    }
    return manager.enqueue(request).toString()
  }

  fun status(id: String): String {
    val data = JSONObject().put("state", "missing")
    manager.query(DownloadManager.Query().setFilterById(id.toLong())).use { cursor ->
      if (cursor.moveToFirst()) {
        val status = cursor.getInt(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS))
        val state = when (status) {
          DownloadManager.STATUS_SUCCESSFUL -> "ready"
          DownloadManager.STATUS_FAILED -> "failed"
          DownloadManager.STATUS_RUNNING -> "active"
          else -> "waiting"
        }
        data.put("state", state)
        data.put("bytes", cursor.getLong(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR)))
        data.put("total", cursor.getLong(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_TOTAL_SIZE_BYTES)))
        if (state == "failed") data.put("reason", cursor.getInt(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_REASON)))
      }
    }
    return data.toString()
  }

  @Synchronized
  fun saveVideo(id: String, folderUri: String, relativePath: String): String {
    val imports = context.getSharedPreferences("flux-download-imports", Context.MODE_PRIVATE)
    val previous = imports.getString(id, null)
    if (previous?.startsWith("ready:") == true) return previous.removePrefix("ready:")
    if (previous != null) {
      val partial = Uri.parse(previous)
      val stillExists = resolver.query(partial, arrayOf(DocumentsContract.Document.COLUMN_DOCUMENT_ID), null, null, null)?.use { it.moveToFirst() } ?: false
      if (stillExists && !DocumentsContract.deleteDocument(resolver, partial)) error("Could not remove a partially saved video.")
    }
    checkDownloadFolder(folderUri)
    val folder = Uri.parse(folderUri)
    val path = relativePath.split('/')
    require(path.none { it.isBlank() || it == "." || it == ".." || it.contains('\\') })
    val source = manager.getUriForDownloadedFile(id.toLong()) ?: error("The download has not finished.")
    var parent = DocumentsContract.buildDocumentUriUsingTree(folder, DocumentsContract.getTreeDocumentId(folder))
    for (segment in path.dropLast(1)) {
      val children = DocumentsContract.buildChildDocumentsUriUsingTree(folder, DocumentsContract.getDocumentId(parent))
      var existing: Uri? = null
      resolver.query(children, arrayOf(DocumentsContract.Document.COLUMN_DOCUMENT_ID, DocumentsContract.Document.COLUMN_DISPLAY_NAME, DocumentsContract.Document.COLUMN_MIME_TYPE), null, null, null)
        ?.use { rows ->
          while (rows.moveToNext()) {
            if (rows.getString(1) == segment && rows.getString(2) == DocumentsContract.Document.MIME_TYPE_DIR) {
              existing = DocumentsContract.buildDocumentUriUsingTree(folder, rows.getString(0))
              break
            }
          }
        }
      parent = existing ?: DocumentsContract.createDocument(resolver, parent, DocumentsContract.Document.MIME_TYPE_DIR, segment)
        ?: error("Could not create the download folder.")
    }
    val header = resolver.openInputStream(source)?.use { input ->
      val bytes = ByteArray(16)
      var offset = 0
      while (offset < bytes.size) {
        val count = input.read(bytes, offset, bytes.size - offset)
        if (count < 0) break
        offset += count
      }
      bytes
    } ?: error("Could not open the downloaded video.")
    val magic = header.toString(Charsets.ISO_8859_1)
    val (extension, mime) = when {
      magic.startsWith("\u001a\u0045\u00df\u00a3") -> "mkv" to "video/x-matroska"
      magic.substring(4, 8) == "ftyp" -> "mp4" to "video/mp4"
      magic.startsWith("RIFF") && magic.substring(8, 12) == "AVI " -> "avi" to "video/x-msvideo"
      magic.startsWith("G") -> "ts" to "video/mp2t"
      else -> error("The downloaded file is not a supported video.")
    }
    val name = "${path.last()}.$extension"
    val target = DocumentsContract.createDocument(resolver, parent, mime, name)
      ?: error("Could not create a file in the selected folder.")
    try {
      check(imports.edit().putString(id, target.toString()).commit()) { "Could not prepare the library import." }
      resolver.openInputStream(source)?.use { input ->
        resolver.openOutputStream(target, "w")?.use { output -> input.copyTo(output) }
          ?: error("Could not write the downloaded file.")
      } ?: error("Could not read the downloaded file.")
      check(imports.edit().putString(id, "ready:$target").commit()) { "Could not finish the library import." }
    } catch (error: Exception) {
      runCatching { DocumentsContract.deleteDocument(resolver, target) }
      throw error
    }
    return target.toString()
  }

  fun remove(id: String): String {
    manager.remove(id.toLong())
    val imports = context.getSharedPreferences("flux-download-imports", Context.MODE_PRIVATE)
    val previous = imports.getString(id, null)
    if (previous != null && !previous.startsWith("ready:")) runCatching { DocumentsContract.deleteDocument(resolver, Uri.parse(previous)) }
    imports.edit().remove(id).apply()
    return id
  }
}
