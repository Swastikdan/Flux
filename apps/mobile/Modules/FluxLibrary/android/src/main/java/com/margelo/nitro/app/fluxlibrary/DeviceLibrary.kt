package com.margelo.nitro.app.fluxlibrary

import android.Manifest.permission
import android.app.Activity
import android.content.ContentUris
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.provider.MediaStore.Video.Media
import com.margelo.nitro.core.Promise
import com.margelo.nitro.renderer.AndroidHost
import java.io.ByteArrayOutputStream
import org.json.JSONArray
import org.json.JSONObject

interface VideoAccessHost {
  fun requestVideoPermissions(permissions: Array<String>)
}

internal object DeviceLibrary {
  private val context get() = AndroidHost.context
  private val videoPermission get() =
    if (Build.VERSION.SDK_INT >= 33) permission.READ_MEDIA_VIDEO else permission.READ_EXTERNAL_STORAGE

  private fun granted(name: String) = context.checkSelfPermission(name) == PackageManager.PERMISSION_GRANTED

  private fun access() = when {
    granted(videoPermission) -> "full"
    Build.VERSION.SDK_INT >= 34 && granted(permission.READ_MEDIA_VISUAL_USER_SELECTED) -> "partial"
    else -> "denied"
  }

  // Only the main thread owns the pending Android dialogs.
  private var pendingAccess: Promise<String>? = null

  fun requestAccess(): Promise<String> {
    val result = Promise<String>()
    val activity = AndroidHost.activity
    activity.runOnUiThread {
      if (access() == "full") {
        result.resolve("full")
      } else if (pendingAccess != null) {
        result.reject(IllegalStateException("Video permission request already open."))
      } else {
        pendingAccess = result
        try {
          val permissions = if (Build.VERSION.SDK_INT >= 34) {
            arrayOf(videoPermission, permission.READ_MEDIA_VISUAL_USER_SELECTED)
          } else arrayOf(videoPermission)
          (activity as VideoAccessHost).requestVideoPermissions(permissions)
        } catch (e: Exception) {
          pendingAccess = null
          result.reject(e)
        }
      }
    }
    return result
  }

  fun accessResult() {
    val result = pendingAccess ?: return
    pendingAccess = null
    result.resolve(access())
  }

  private fun generation(): String {
    if (Build.VERSION.SDK_INT < 30) return ""
    return MediaStore.getExternalVolumeNames(context).sorted().joinToString("|") { volume ->
      "$volume:${MediaStore.getVersion(context, volume)}:${MediaStore.getGeneration(context, volume)}"
    }
  }

  @Suppress("DEPRECATION")
  fun snapshot(previous: String): String {
    val access = access()
    // Re-query partial grants even if the underlying media index did not change.
    // Capture before reading so changes during the query trigger another pass.
    val token = if (access == "full") generation() else ""
    val response = JSONObject().put("access", access).put("token", token)
    if (token.isNotEmpty() && token == previous) return response.toString()
    val files = JSONArray()
    response.put("files", files)
    if (access == "denied") return response.toString()

    val modern = Build.VERSION.SDK_INT >= 29
    val columns = mutableListOf(Media._ID, Media.DISPLAY_NAME, Media.SIZE, Media.DATE_MODIFIED, Media.DURATION)
    if (modern) {
      columns.add(Media.RELATIVE_PATH)
      columns.add(Media.VOLUME_NAME)
    } else columns.add(Media.DATA)
    val external = Media.EXTERNAL_CONTENT_URI
    val selection = if (modern) "${Media.SIZE} > 0 AND ${Media.IS_PENDING} = 0" else "${Media.SIZE} > 0"
    val cursor = context.contentResolver.query(external, columns.toTypedArray(), selection, null, null)
      ?: error("Could not read device videos.")
    val primaryPrefix = if (modern) "" else Environment.getExternalStorageDirectory().path + "/"
    cursor.use {
      while (it.moveToNext()) {
        val name = it.getString(1) ?: continue
        val location = it.getString(5).orEmpty()
        val (volume, path) = when {
          modern -> {
            val parent = location.trimEnd('/')
            (it.getString(6) ?: continue) to (if (parent.isEmpty()) name else "$parent/$name")
          }
          location.startsWith(primaryPrefix) -> "external_primary" to location.removePrefix(primaryPrefix)
          location.startsWith("/storage/") -> {
            val relative = location.removePrefix("/storage/")
            relative.substringBefore('/') to relative.substringAfter('/', name)
          }
          else -> "external" to name
        }
        val collection = if (modern) Media.getContentUri(volume) else external
        val uri = ContentUris.withAppendedId(collection, it.getLong(0))
        files.put(JSONObject()
          .put("uri", uri.toString())
          .put("name", name)
          .put("relativePath", path)
          .put("volume", volume)
          .put("size", it.getLong(2))
          .put("modifiedAt", it.getLong(3) * 1000L)
          .put("durationMs", it.getLong(4)))
      }
    }
    return response.toString()
  }

  const val REQUEST_BACKUP = 0x51F2
  private const val MAX_BYTES = 32 * 1024 * 1024
  private data class Backup(val result: Promise<String>, val payload: String?)
  private var pendingBackup: Backup? = null

  fun backup(action: String, data: String): Promise<String> {
    require(action == "save" || action == "restore")
    val save = action == "save"
    require(!save || data.toByteArray().size <= MAX_BYTES) { "Backup exceeds 32 MB." }
    val result = Promise<String>()
    val activity = AndroidHost.activity
    activity.runOnUiThread {
      if (pendingBackup != null) {
        result.reject(IllegalStateException("Backup picker already open."))
        return@runOnUiThread
      }
      pendingBackup = Backup(result, if (save) data else null)
      try {
        val intent = Intent(if (save) Intent.ACTION_CREATE_DOCUMENT else Intent.ACTION_OPEN_DOCUMENT).apply {
          addCategory(Intent.CATEGORY_OPENABLE)
          putExtra(Intent.EXTRA_LOCAL_ONLY, true)
          type = "application/json"
          if (save) putExtra(Intent.EXTRA_TITLE, "Flux-library.json")
        }
        activity.startActivityForResult(intent, REQUEST_BACKUP)
      } catch (e: Exception) {
        pendingBackup = null
        result.reject(e)
      }
    }
    return result
  }

  fun backupResult(resultCode: Int, data: Intent?) {
    val (result, payload) = pendingBackup ?: return
    pendingBackup = null
    val uri = data?.data
    if (resultCode != Activity.RESULT_OK || uri == null) {
      result.resolve("")
      return
    }
    Promise.parallel {
      try {
        require(uri.scheme == "content") { "Choose a local backup document." }
        val resolver = context.contentResolver
        if (payload != null) {
          val stream = resolver.openOutputStream(uri, "wt") ?: error("Cannot write backup.")
          stream.use { it.write(payload.toByteArray()) }
          result.resolve("saved")
        } else {
          val stream = resolver.openInputStream(uri) ?: error("Cannot open backup.")
          val output = ByteArrayOutputStream()
          stream.use {
            val buffer = ByteArray(16384)
            while (true) {
              val count = it.read(buffer)
              if (count < 0) break
              require(output.size() + count <= MAX_BYTES) { "Backup exceeds 32 MB." }
              output.write(buffer, 0, count)
            }
          }
          val json = output.toString("UTF-8")
          require(json.isNotBlank()) { "Empty backup." }
          result.resolve(json)
        }
      } catch (e: Exception) {
        result.reject(e)
      }
    }
  }
}
