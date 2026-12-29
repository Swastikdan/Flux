package com.margelo.nitro.app.fluxlibrary

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.Uri
import android.os.Build
import android.os.IBinder
import java.io.File
import java.net.HttpURLConnection
import java.util.UUID
import java.util.concurrent.Executors
import org.json.JSONArray
import org.json.JSONObject

/** A serial Android foreground queue. Authentication stays in memory. */
class OfflineDownloads : Service() {
  private val worker = Executors.newSingleThreadExecutor()
  private val owned = mutableMapOf<String, Transfer>()

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val channel = "flux-offline-downloads"
    getSystemService(NotificationManager::class.java).createNotificationChannel(
      NotificationChannel(channel, "Offline downloads", NotificationManager.IMPORTANCE_LOW),
    )
    val notification = Notification.Builder(this, channel)
      .setSmallIcon(android.R.drawable.stat_sys_download)
      .setContentTitle("Flux downloads")
      .setOngoing(true)
      .build()
    if (Build.VERSION.SDK_INT >= 29) startForeground(61, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
    else startForeground(61, notification)

    val key = intent?.getStringExtra("key")
    val attempt = intent?.getStringExtra("attempt")
    if (key == null || attempt == null) {
      stopSelf(startId)
      return START_NOT_STICKY
    }
    val job = synchronized(lock) {
      active[key]?.takeIf { it.attempt == attempt }?.also { owned[key] = it }
    }
    // Keep stopSelfResult ordered with earlier commands, even if this job was paused while queued.
    worker.execute {
      try {
        if (job != null) transfer(key, job)
      } finally {
        synchronized(lock) { if (owned[key] === job) owned.remove(key) }
        stopSelfResult(startId)
      }
    }
    return START_NOT_STICKY
  }

  override fun onTimeout(startId: Int, fgsType: Int) {
    stopSelf()
  }

  override fun onDestroy() {
    val toClose = mutableListOf<HttpURLConnection?>()
    synchronized(lock) {
      for ((key, job) in owned) {
        if (active[key] === job) {
          job.cancelled = true
          toClose.add(job.connection)
          active.remove(key)
          progress.remove(key)
        }
      }
    }
    for (conn in toClose) runCatching { conn?.disconnect() }
    worker.shutdownNow()
    super.onDestroy()
  }

  private fun transfer(key: String, job: Transfer) {
    val run = job.run
    val directory = directory(this)
    val part = File(directory, "$run.part")
    try {
      val extension = synchronized(lock) {
        if (active[key] !== job) return
        val record = record(this, key) ?: return
        change(this, key, record.put("status", "downloading"))
        record.getString("extension")
      }
      val destination = File(directory, "$run.$extension")
      val existingBytes = if (part.isFile) part.length().coerceAtLeast(0L) else 0L
      val connection = openDownload(job.address, job.token, existingBytes, job.network)
      synchronized(lock) {
        if (job.cancelled || active[key] !== job) {
          runCatching { connection.disconnect() }
          return
        }
        job.connection = connection
      }
      try {
        val code = connection.responseCode
        check(code == 200 || (existingBytes > 0L && code == 206)) { "The server returned HTTP $code." }
        val appending = existingBytes > 0L && code == 206
        val contentLength = connection.contentLengthLong
        val expected = if (appending) {
          parseContentRangeTotal(connection.getHeaderField("Content-Range"))
            ?: if (contentLength >= 0L) existingBytes + contentLength else -1L
        } else {
          contentLength
        }
        check(connection.contentType?.substringBefore(';')?.lowercase()?.let {
          it.startsWith("video/") || it == "application/octet-stream" || it == "application/mp4"
        } == true) { "The server did not return a video." }
        var bytes = if (appending) existingBytes else 0L
        var reportedAt = 0L
        if (appending && expected > 0L) {
          synchronized(lock) {
            if (active[key] === job) progress[key] = bytes to expected
          }
        }
        connection.inputStream.use { input ->
          java.io.FileOutputStream(part, appending).use { output ->
            val buffer = ByteArray(64 * 1024)
            while (true) {
              if (job.cancelled || Thread.currentThread().isInterrupted) return
              val count = input.read(buffer)
              if (count < 0) break
              if (job.cancelled) return
              output.write(buffer, 0, count)
              bytes += count
              val now = android.os.SystemClock.elapsedRealtime()
              if (now - reportedAt >= 750) {
                synchronized(lock) {
                  if (active[key] === job) progress[key] = bytes to expected
                }
                reportedAt = now
              }
            }
          }
        }
        check(bytes > 0 && (expected < 0 || bytes == expected)) { "The download was incomplete." }
        synchronized(lock) {
          if (active[key] !== job) return
          val entry = record(this, key) ?: return
          check(part.renameTo(destination)) { "Could not save the video." }
          try {
            pausedSources.remove(key)
            change(this, key, entry.put("status", "completed")
              .put("file", destination.name).put("bytes", bytes))
            progress.remove(key)
          } catch (error: Exception) {
            destination.delete()
            throw error
          }
        }
      } finally {
        job.connection = null
        runCatching { connection.disconnect() }
      }
    } catch (error: Exception) {
      synchronized(lock) {
        if (active[key] === job && !job.cancelled) {
          pausedSources.remove(key)
          record(this, key)?.let {
            change(this, key, it.put("status", "failed")
              .put("error", error.message ?: "Could not download the video."))
          }
        }
      }
    } finally {
      val shouldDeletePart = synchronized(lock) {
        if (active[key] === job) {
          active.remove(key)
          progress.remove(key)
        }
        val saved = record(this, key)
        val retain = saved?.optString("run") == run &&
          (saved.optString("status") == "paused" || active[key]?.run == run)
        !retain
      }
      if (shouldDeletePart) part.delete()
    }
  }

  private class Transfer(
    val run: String,
    val address: String,
    val token: String,
    val network: Network?,
    val wifiOnly: Boolean,
  ) {
    val attempt: String = UUID.randomUUID().toString()
    @Volatile var cancelled = false
    @Volatile var connection: HttpURLConnection? = null
  }

  companion object {
    fun wifiNetwork(context: Context): Network? {
      val manager = context.getSystemService(ConnectivityManager::class.java)
      val network = manager.activeNetwork ?: return null
      val caps = manager.getNetworkCapabilities(network) ?: return null
      return network.takeIf { caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) &&
        !caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) }
    }

    private fun parseContentRangeTotal(header: String?): Long? {
      if (header == null) return null
      val slash = header.lastIndexOf('/')
      if (slash < 0) return null
      return header.substring(slash + 1).trim().toLongOrNull()
    }

    private fun openDownload(address: String, token: String, rangeStart: Long, network: Network?): HttpURLConnection {
      return FluxLan.open(address, network).apply {
        setRequestProperty("Authorization", "Bearer $token")
        setRequestProperty("Accept-Encoding", "identity")
        if (rangeStart > 0L) setRequestProperty("Range", "bytes=$rangeStart-")
      }
    }

    private val lock = Any()
    private val active = mutableMapOf<String, Transfer>()
    private val progress = mutableMapOf<String, Pair<Long, Long>>()
    private val pausedSources = mutableMapOf<String, Triple<String, String, Boolean>>()
    private val extensions = setOf("mp4", "m4v", "mkv", "webm", "mov", "avi", "ts", "mpeg", "mpg", "3gp", "ogv")

    private fun store(context: Context) = context.getSharedPreferences("flux.offline.downloads", Context.MODE_PRIVATE)
    private fun record(context: Context, key: String): JSONObject? =
      store(context).getString(key, null)?.let { raw -> runCatching { JSONObject(raw) }.getOrNull() }
    private fun change(context: Context, key: String, value: JSONObject) {
      check(store(context).edit().putString(key, value.toString()).commit()) { "Could not save the download state." }
    }
    private fun directory(context: Context) = File(context.filesDir, "offline").apply { mkdirs() }

    fun enqueue(context: Context, key: String, address: String, token: String, name: String, filename: String, certification: String, wifiOnly: Boolean): String {
      val network = if (wifiOnly) checkNotNull(wifiNetwork(context)) { "Wi-Fi required." } else null
      val extension = filename.substringAfterLast('.', "").lowercase()
      require(extension in extensions) { "This video format cannot be downloaded." }
      require(key.isNotBlank() && name.isNotBlank() && token.isNotBlank())
      synchronized(lock) {
        val saved = record(context, key)
        if (wifiOnly && saved != null && saved.optString("status") != "failed") return ""
        if (active.containsKey(key) || (saved?.optString("status") == "completed" && File(directory(context), saved.optString("file")).isFile)) return ""
        val existingRun = saved?.optString("run")?.takeIf { it.isNotEmpty() }
        val canContinuePaused = saved?.optString("status") == "paused" &&
          existingRun != null &&
          File(directory(context), "$existingRun.part").isFile
        val run = if (canContinuePaused) {
          existingRun!!
        } else {
          existingRun?.let { File(directory(context), "$it.part").delete() }
          UUID.randomUUID().toString()
        }
        pausedSources[key] = Triple(address, token, wifiOnly)
        val entry = JSONObject().put("key", key).put("name", name.take(240))
          .put("certification", certification).put("extension", extension)
          .put("status", "queued").put("run", run).put("wifiOnly", wifiOnly)
        if (canContinuePaused) {
          val bytes = saved?.optLong("bytes", -1L) ?: -1L
          val total = saved?.optLong("total", -1L) ?: -1L
          if (bytes > 0L) entry.put("bytes", bytes)
          if (total > 0L) entry.put("total", total)
        }
        change(context, key, entry)
        try {
          startTransfer(context, key, run, address, token, network, wifiOnly)
          return run
        } catch (error: Exception) {
          if (canContinuePaused && saved != null) change(context, key, saved)
          else {
            pausedSources.remove(key)
            change(context, key, entry.put("status", "failed").put("error", "Could not start the download."))
          }
          throw error
        }
      }
    }

    fun pause(context: Context, key: String) {
      val cancelledJob = synchronized(lock) {
        val saved = record(context, key) ?: return@synchronized null
        val status = saved.optString("status")
        if (status != "queued" && status != "downloading") return@synchronized null
        val currentProgress = progress[key]
        val next = saved.put("status", "paused")
        if (currentProgress != null) {
          next.put("bytes", currentProgress.first)
          if (currentProgress.second > 0L) next.put("total", currentProgress.second)
        }
        change(context, key, next)
        val job = active.remove(key)
        job?.cancelled = true
        progress.remove(key)
        job
      }
      cancelledJob?.connection?.let { conn -> Thread { runCatching { conn.disconnect() } }.start() }
    }

    private fun startTransfer(
      context: Context,
      key: String,
      run: String,
      address: String,
      token: String,
      network: Network? = null,
      wifiOnly: Boolean = false,
    ) {
      val job = Transfer(run, address, token, network, wifiOnly)
      active[key] = job
      try {
        // Keep credentials strictly in memory; only pass key + attempt via Intent extras.
        context.startForegroundService(
          Intent(context, OfflineDownloads::class.java)
            .putExtra("key", key)
            .putExtra("attempt", job.attempt),
        )
      } catch (error: Exception) {
        active.remove(key)
        throw error
      }
    }

    fun resume(context: Context, key: String): String = synchronized(lock) {
      val saved = record(context, key) ?: return@synchronized "missing"
      if (saved.optString("status") != "paused") return@synchronized "ok"
      if (active.containsKey(key)) return@synchronized "ok"
      val source = pausedSources[key] ?: return@synchronized "missing-source"
      val wifiOnly = saved.optBoolean("wifiOnly", source.third)
      val network = if (wifiOnly) wifiNetwork(context) ?: return@synchronized "wifi-required" else null
      val run = saved.optString("run").takeIf { it.isNotEmpty() } ?: UUID.randomUUID().toString()
      val next = JSONObject(saved.toString()).put("status", "queued").put("run", run)
      change(context, key, next)
      try {
        startTransfer(context, key, run, source.first, source.second, network, wifiOnly)
        "ok"
      } catch (error: Exception) {
        change(context, key, saved)
        throw error
      }
    }

    fun list(context: Context): String = synchronized(lock) {
      val rows = JSONArray()
      val directory = File(context.filesDir, "offline")
      for ((key, raw) in store(context).all) {
        val item = (raw as? String)?.let { runCatching { JSONObject(it) }.getOrNull() } ?: continue
        val file = item.optString("file").takeIf { it.isNotEmpty() }?.let { File(directory, it) }
        when {
          item.optString("status") == "completed" && file?.isFile == true ->
            item.put("uri", Uri.fromFile(file).toString())
          item.optString("status") == "paused" -> Unit
          active[key] == null && item.optString("status") != "failed" ->
            item.put("status", "failed").put("error", "The download was interrupted or the file is missing.")
        }
        progress[key]?.let { (bytes, total) -> item.put("bytes", bytes).put("total", total) }
        rows.put(item)
      }
      rows.toString()
    }

    fun remove(context: Context, key: String) {
      val cancelledJob = synchronized(lock) {
        val record = record(context, key) ?: return@synchronized null
        val file = record.optString("file").takeIf { it.isNotEmpty() }?.let { File(directory(context), it) }
        if (file?.exists() == true) check(file.delete()) { "Could not delete the downloaded video." }
        val job = active.remove(key)
        job?.cancelled = true
        progress.remove(key)
        pausedSources.remove(key)
        val part = record.optString("run").takeIf { it.isNotEmpty() }?.let { File(directory(context), "$it.part") }
        part?.delete()
        check(store(context).edit().remove(key).commit()) { "Could not remove the download." }
        job
      }
      cancelledJob?.connection?.let { conn -> Thread { runCatching { conn.disconnect() } }.start() }
    }
  }
}
