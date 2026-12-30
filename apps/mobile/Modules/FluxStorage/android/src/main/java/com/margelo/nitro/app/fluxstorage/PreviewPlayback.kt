package com.margelo.nitro.app.fluxstorage

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.media.MediaMetadata
import android.media.session.MediaSession
import android.media.session.PlaybackState
import android.os.Handler
import android.os.Looper
import org.json.JSONObject

/** The embedded player reports progress every four seconds. Never infer playback from a page load. */
internal class PreviewPlayback(
  private val context: Context,
  private val title: String,
  private val close: () -> Unit,
) {
  private val manager = context.getSystemService(NotificationManager::class.java)
  private val handler = Handler(Looper.getMainLooper())
  private val expire = Runnable { clear() }
  private var session: MediaSession? = null
  private var lastPosition = -1L

  fun update(raw: String) {
    val event = runCatching { JSONObject(raw) }.getOrNull() ?: return
    when (event.optString("event")) {
      "pause", "ended" -> return clear()
      "timeupdate" -> Unit
      else -> return
    }
    val duration = event.optDouble("duration")
    val position = event.optDouble("position")
    if (!duration.isFinite() || duration <= 0 || duration > 604800 ||
        !position.isFinite() || position < 0 || position > duration) return
    val millis = (position * 1000).toLong()
    if (millis == lastPosition || millis == 0L) return
    lastPosition = millis
    handler.removeCallbacks(expire)
    handler.postDelayed(expire, 15000L)
    val state = PlaybackState.Builder()
      .setActions(PlaybackState.ACTION_STOP)
      .setState(PlaybackState.STATE_PLAYING, millis, 1f)
      .build()
    session?.let { it.setPlaybackState(state); return }
    // Notification failures must not interrupt the WebView or progress sync.
    runCatching {
      val media = MediaSession(context, "Flux online")
      session = media
      media.setCallback(object : MediaSession.Callback() {
        override fun onStop() = close()
      })
      media.setMetadata(MediaMetadata.Builder()
        .putString(MediaMetadata.METADATA_KEY_TITLE, title)
        .putLong(MediaMetadata.METADATA_KEY_DURATION, (duration * 1000).toLong())
        .build())
      media.setPlaybackState(state)
      media.isActive = true
      val channel = "background_audio"
      manager.createNotificationChannel(
        NotificationChannel(channel, "Media playback", NotificationManager.IMPORTANCE_LOW)
      )
      manager.notify(4202, Notification.Builder(context, channel)
        .setSmallIcon(android.R.drawable.ic_media_play)
        .setContentTitle(title)
        .setContentText("Playing online")
        .setStyle(Notification.MediaStyle().setMediaSession(media.sessionToken))
        .setOnlyAlertOnce(true)
        .setOngoing(true)
        .build())
    }.onFailure { clear() }
  }

  fun clear() {
    handler.removeCallbacks(expire)
    lastPosition = -1L
    session?.release()
    session = null
    manager.cancel(4202)
  }
}
