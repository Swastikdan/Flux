package com.margelo.nitro.app.fluxlibrary

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.provider.DocumentsContract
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
      addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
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
    if (rootId.isNotEmpty()) scanChildren(tree, rootId, "", files, 0)
    JSONObject()
      .put("name", rootName)
      .put("uri", uri)
      .put("files", files)
      .toString()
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
    } ?: return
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
          Intent.FLAG_GRANT_READ_URI_PERMISSION,
        )
      } catch (_: SecurityException) {
        // Some providers do not support persistable permissions.
      }
      promise.resolve(uri.toString())
    }
  }
}
