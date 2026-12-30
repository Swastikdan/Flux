package com.margelo.nitro.app.fluxvideo

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.graphics.drawable.Icon
import android.media.MediaMetadata
import android.media.session.MediaSession
import android.media.session.PlaybackState
import androidx.media3.common.Player

/** One media session follows the active player across fullscreen, PiP and background audio. */
class BackgroundAudioService : Service() {
  private lateinit var session: MediaSession

  private var observed: Player? = null
  private val stateListener = object : Player.Listener {
    override fun onEvents(player: Player, events: Player.Events) {
      if (player !== current) return
      if (events.containsAny(Player.EVENT_IS_PLAYING_CHANGED, Player.EVENT_POSITION_DISCONTINUITY,
          Player.EVENT_PLAYBACK_PARAMETERS_CHANGED)) publishState(player)
    }
  }

  private fun publishState(player: Player) {
    session.setPlaybackState(PlaybackState.Builder()
      .setActions(PlaybackState.ACTION_STOP or PlaybackState.ACTION_PAUSE)
      .setState(if (player.isPlaying) PlaybackState.STATE_PLAYING else PlaybackState.STATE_BUFFERING,
        player.currentPosition, if (player.isPlaying) player.playbackParameters.speed else 0f)
      .build())
  }

  override fun onBind(intent: Intent?) = null

  override fun onCreate() {
    super.onCreate()
    session = MediaSession(this, "Flux")
    session.setCallback(object : MediaSession.Callback() {
      override fun onStop() = stopPlayback()
      override fun onPause() = stopPlayback()
    })
    val player = current
    val title = player?.currentMediaItem?.mediaMetadata?.title?.toString()?.takeIf { it.isNotBlank() } ?: "Flux"
    val metadata = MediaMetadata.Builder().putString(MediaMetadata.METADATA_KEY_TITLE, title)
    if (player != null) {
      if (player.duration > 0) metadata.putLong(MediaMetadata.METADATA_KEY_DURATION, player.duration)
      publishState(player)
      player.addListener(stateListener)
      observed = player
    }
    session.setMetadata(metadata.build())
    session.isActive = true
    val channel = "background_audio"
    getSystemService(NotificationManager::class.java).createNotificationChannel(
      NotificationChannel(channel, "Media playback", NotificationManager.IMPORTANCE_LOW)
    )
    val stop = PendingIntent.getService(this, 0,
      Intent(this, BackgroundAudioService::class.java).setAction(STOP), PendingIntent.FLAG_IMMUTABLE)
    startForeground(4201, Notification.Builder(this, channel)
      .setSmallIcon(android.R.drawable.ic_media_play)
      .setContentTitle(title)
      .setContentText("Now playing")
      .setStyle(Notification.MediaStyle().setMediaSession(session.sessionToken).setShowActionsInCompactView(0))
      .addAction(Notification.Action.Builder(Icon.createWithResource(this, android.R.drawable.ic_media_pause), "Pause", stop).build())
      .setOngoing(true)
      .build())
  }

  private fun stopPlayback() {
    val notify = onUserPause
    current?.pause()
    notify?.invoke()
    stopSelf()
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent?.action == STOP || current == null) stopPlayback()
    return START_NOT_STICKY
  }

  override fun onDestroy() {
    observed?.removeListener(stateListener)
    observed = null
    session.release()
    super.onDestroy()
  }

  companion object {
    private const val STOP = "app.flux.STOP_AUDIO"
    private var current: Player? = null
    private var onUserPause: (() -> Unit)? = null
    private var detached = false
    private var listener: Player.Listener? = null

    fun start(context: Context, player: Player, onPause: () -> Unit) {
      if (current === player || !player.playWhenReady || player.playbackState == Player.STATE_ENDED) return
      current?.let { stop(context, it) }
      val app = context.applicationContext
      val intent = Intent(app, BackgroundAudioService::class.java)
      // Android may deny foreground service starts during a transition.
      if (runCatching { app.startForegroundService(intent) }.getOrNull() == null) return
      current = player
      onUserPause = onPause
      listener = object : Player.Listener {
        override fun onEvents(player: Player, events: Player.Events) {
          if (!player.playWhenReady || player.playbackState == Player.STATE_ENDED ||
            player.playbackState == Player.STATE_IDLE) stop(app, player)
        }
      }.also(player::addListener)
    }

    fun detach(player: Player): Boolean {
      if (current !== player) return false
      onUserPause = null
      detached = true
      return true
    }

    fun stop(context: Context, player: Player) {
      if (current !== player) return
      current = null
      onUserPause = null
      listener?.let(player::removeListener)
      listener = null
      if (detached) player.release()
      detached = false
      context.stopService(Intent(context, BackgroundAudioService::class.java))
    }

    fun stopPrevious(context: Context) {
      current?.let { stop(context, it) }
    }
  }
}
