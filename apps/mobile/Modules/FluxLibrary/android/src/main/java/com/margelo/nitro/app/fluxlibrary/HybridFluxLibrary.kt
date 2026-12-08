package com.margelo.nitro.app.fluxlibrary

import android.app.Activity
import android.content.Intent
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.Uri
import android.os.Build
import android.provider.DocumentsContract
import android.view.HapticFeedbackConstants
import com.margelo.nitro.core.ArrayBuffer
import com.margelo.nitro.core.Promise
import com.margelo.nitro.renderer.AndroidHost
import org.json.JSONArray
import org.json.JSONObject

class HybridFluxLibrary : HybridFluxLibrarySpec() {
  override fun pickFolder(): Promise<String> {
    val activity = AndroidHost.activity
    val promise = Promise<String>()
    synchronized(Pending) {
      Pending.promise?.reject(IllegalStateException("Another folder picker is already open."))
      Pending.promise = promise
    }
    val intent = Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).apply {
      addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
      addFlags(Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION)
      addFlags(Intent.FLAG_GRANT_PREFIX_URI_PERMISSION)
    }
    activity.startActivityForResult(intent, REQUEST_FOLDER)
    return promise
  }

  override fun scanFolder(uri: String): Promise<String> = Promise.parallel {
    val context = AndroidHost.context
    val tree = Uri.parse(uri)
    val files = JSONArray()
    val rootName = queryName(tree) ?: "Media folder"
    val rootId = try {
      DocumentsContract.getTreeDocumentId(tree)
    } catch (_: IllegalArgumentException) {
      ""
    }
    if (rootId.isEmpty()) throw IllegalArgumentException("Choose a media folder again.")
    scanChildren(tree, rootId, "", files, 0)
    JSONObject()
      .put("name", rootName)
      .put("uri", uri)
      .put("files", files)
      .toString()
  }

  override fun deleteVideo(rootUri: String, fileUri: String): Promise<String> = Promise.parallel {
    val root = Uri.parse(rootUri)
    val file = Uri.parse(fileUri)
    val resolver = AndroidHost.context.contentResolver
    require(root.authority == file.authority && DocumentsContract.getTreeDocumentId(root) == DocumentsContract.getTreeDocumentId(file))
    require(DocumentsContract.getDocumentId(file) != DocumentsContract.getTreeDocumentId(root))
    val type = resolver.getType(file)
    val name = resolver.query(file, arrayOf(DocumentsContract.Document.COLUMN_DISPLAY_NAME), null, null, null)
      ?.use { if (it.moveToFirst()) it.getString(0) else null }
    require(name != null && type != DocumentsContract.Document.MIME_TYPE_DIR && isVideo(name, type.orEmpty()))
    if (!DocumentsContract.deleteDocument(resolver, file)) error("The storage provider could not delete this file.")
    fileUri
  }

  override fun discoverServers(): Promise<String> = Promise.parallel { FluxLan.discover() }
  override fun serverCertificate(address: String): Promise<String> = Promise.parallel { FluxLan.certificate(address) }
  override fun trustServer(address: String, fingerprint: String): Promise<String> =
    Promise.parallel { FluxLan.trust(address, fingerprint) }
  override fun requestServer(address: String, options: String): Promise<String> =
    Promise.parallel { FluxLan.request(address, options) }

  override fun requestServerArtwork(address: String, token: String): Promise<ArrayBuffer> =
    Promise.parallel { FluxLan.artwork(address, token) }

  override fun queueDownload(key: String, url: String, token: String, name: String, filename: String, certification: String): Promise<String> =
    Promise.parallel {
      OfflineDownloads.enqueue(AndroidHost.context, key, url, token, name, filename, certification)
      ""
    }

  override fun listDownloads(): Promise<String> = Promise.parallel { OfflineDownloads.list(AndroidHost.context) }

  override fun pauseDownload(key: String): Promise<String> = Promise.parallel {
    OfflineDownloads.pause(AndroidHost.context, key)
    ""
  }

  override fun resumeDownload(key: String): Promise<String> = Promise.parallel {
    OfflineDownloads.resume(AndroidHost.context, key)
  }

  override fun removeDownload(key: String): Promise<String> = Promise.parallel {
    OfflineDownloads.remove(AndroidHost.context, key)
    ""
  }

  override fun promptDownloadAccount(create: Boolean): Promise<String> {
    val activity = AndroidHost.activity
    val result = Promise<String>()
    activity.runOnUiThread {
      val username = android.widget.EditText(activity).apply {
        hint = "Username"
        setSingleLine()
      }
      val email = if (create) android.widget.EditText(activity).apply {
        hint = "Email"
        setSingleLine()
        inputType = android.text.InputType.TYPE_CLASS_TEXT or android.text.InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS
      } else null
      val password = android.widget.EditText(activity).apply {
        hint = "Password"
        inputType = android.text.InputType.TYPE_CLASS_TEXT or android.text.InputType.TYPE_TEXT_VARIATION_PASSWORD
      }
      val fields = android.widget.LinearLayout(activity).apply {
        orientation = android.widget.LinearLayout.VERTICAL
        val padding = (24 * resources.displayMetrics.density).toInt()
        setPadding(padding, 0, padding, 0)
        addView(username)
        email?.let { addView(it) }
        addView(password)
      }
      var credentials = ""
      androidx.appcompat.app.AlertDialog.Builder(activity)
        .setTitle(if (create) "Create a Movy account" else "Sign in to Movy")
        .setView(fields)
        .setNegativeButton("Cancel", null)
        .setPositiveButton(if (create) "Create account" else "Sign in") { _, _ ->
          credentials = JSONObject().put("username", username.text.toString().trim())
            .put("password", password.text.toString()).put("email", email?.text?.toString()?.trim()).toString()
          password.text.clear()
        }
        .create().apply {
          setOnDismissListener { result.resolve(credentials) }
          show()
        }
    }
    return result
  }

  override fun startCast(uri: String, title: String, seconds: Double) = FluxCast.start(uri, title, seconds)
  override fun castStatus() = FluxCast.status()
  override fun castCommand(command: String, seconds: Double) = FluxCast.command(command, seconds)

  override fun isOnline(): Boolean {
    val connectivity = AndroidHost.context.getSystemService(ConnectivityManager::class.java)
    return connectivity.getNetworkCapabilities(connectivity.activeNetwork)
      ?.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED) == true
  }

  override fun installedBuild(): Double = AndroidTransfers.installedBuild()
  override fun installUpdate(url: String, sha256: String): Promise<String> = AndroidTransfers.installUpdate(url, sha256)

  override fun haptic(style: String) {
    val activity = runCatching { AndroidHost.activity }.getOrNull() ?: return
    val constant = when (style) {
      "selection" -> HapticFeedbackConstants.CLOCK_TICK
      "longPress" -> HapticFeedbackConstants.LONG_PRESS
      "medium" -> HapticFeedbackConstants.CONTEXT_CLICK
      "toggleOn" -> if (Build.VERSION.SDK_INT >= 34) HapticFeedbackConstants.TOGGLE_ON else HapticFeedbackConstants.CONTEXT_CLICK
      "toggleOff" -> if (Build.VERSION.SDK_INT >= 34) HapticFeedbackConstants.TOGGLE_OFF else HapticFeedbackConstants.CLOCK_TICK
      "success" -> if (Build.VERSION.SDK_INT >= 30) HapticFeedbackConstants.CONFIRM else HapticFeedbackConstants.CONTEXT_CLICK
      "error" -> if (Build.VERSION.SDK_INT >= 30) HapticFeedbackConstants.REJECT else HapticFeedbackConstants.LONG_PRESS
      else -> HapticFeedbackConstants.KEYBOARD_TAP
    }
    activity.runOnUiThread {
      activity.window?.decorView?.performHapticFeedback(constant)
    }
  }

  private fun queryName(uri: Uri): String? {
    val context = AndroidHost.context
    val documentId = try {
      DocumentsContract.getTreeDocumentId(uri)
    } catch (_: IllegalArgumentException) {
      return null
    }
    val documentUri = DocumentsContract.buildDocumentUriUsingTree(uri, documentId)
    context.contentResolver.query(
      documentUri,
      arrayOf(DocumentsContract.Document.COLUMN_DISPLAY_NAME),
      null,
      null,
      null,
    )?.use { cursor ->
      if (cursor.moveToFirst()) return cursor.getString(0)
    }
    return null
  }

  private fun scanChildren(tree: Uri, documentId: String, parent: String, output: JSONArray, depth: Int) {
    if (depth > 24 || output.length() >= 5000) return
    val context = AndroidHost.context
    val childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(tree, documentId)
    val columns = arrayOf(
      DocumentsContract.Document.COLUMN_DOCUMENT_ID,
      DocumentsContract.Document.COLUMN_DISPLAY_NAME,
      DocumentsContract.Document.COLUMN_MIME_TYPE,
      DocumentsContract.Document.COLUMN_SIZE,
      DocumentsContract.Document.COLUMN_LAST_MODIFIED,
    )
    val cursor = try {
      context.contentResolver.query(childrenUri, columns, null, null, null)
    } catch (_: SecurityException) {
      null
    } ?: if (depth == 0) throw SecurityException("Choose the media folder again to restore access.") else return
    cursor.use {
      while (it.moveToNext() && output.length() < 5000) {
        val documentId = it.getString(0) ?: continue
        val name = it.getString(1) ?: continue
        val mime = it.getString(2) ?: ""
        val size = if (it.isNull(3)) 0L else it.getLong(3)
        val modified = if (it.isNull(4)) 0L else it.getLong(4)
        val relative = if (parent.isEmpty()) name else "$parent/$name"
        if (mime == DocumentsContract.Document.MIME_TYPE_DIR) {
          scanChildren(tree, documentId, relative, output, depth + 1)
          continue
        }
        if (!isVideo(name, mime)) continue
        val fileUri = DocumentsContract.buildDocumentUriUsingTree(tree, documentId)
        output.put(
          JSONObject()
            .put("uri", fileUri.toString())
            .put("name", name)
            .put("relativePath", relative)
            .put("size", size)
            .put("modifiedAt", modified),
        )
      }
    }
  }

  private fun isVideo(name: String, mime: String): Boolean {
    if (mime.startsWith("video/")) return true
    val extension = name.substringAfterLast('.', "").lowercase()
    return extension in setOf("mp4", "m4v", "mov", "mkv", "webm", "avi", "ts", "m2ts", "wmv", "flv")
  }

  companion object : HybridFluxLibrarySpec.Companion {
    private const val REQUEST_FOLDER = 0x51F1
    private object Pending {
      var promise: Promise<String>? = null
    }

    fun installLan(context: android.content.Context) = FluxLan.install(context)

    override fun constructor(): HybridFluxLibrary = HybridFluxLibrary()

    /** Called by MainActivity after the system folder picker returns. */
    @JvmStatic
    fun handleActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
      if (requestCode != REQUEST_FOLDER) return
      val promise = synchronized(Pending) {
        val current = Pending.promise
        Pending.promise = null
        current
      } ?: return
      if (resultCode != Activity.RESULT_OK) {
        promise.resolve("")
        return
      }
      val uri = data?.data
      if (uri == null) {
        promise.resolve("")
        return
      }
      try {
        AndroidHost.context.contentResolver.takePersistableUriPermission(
          uri,
          data.flags and (Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION),
        )
      } catch (_: SecurityException) {
        // Some providers do not support persistable permissions.
      }
      promise.resolve(uri.toString())
    }
  }
}
