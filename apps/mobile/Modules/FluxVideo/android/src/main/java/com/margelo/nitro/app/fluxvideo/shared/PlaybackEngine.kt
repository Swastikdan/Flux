package com.margelo.nitro.app.fluxvideo

import android.app.ActivityManager
import android.content.Context
import androidx.media3.datasource.DataSource
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import java.security.MessageDigest

@androidx.annotation.OptIn(androidx.media3.common.util.UnstableApi::class)
internal fun playbackEngine(
  context: Context,
  data: DataSource.Factory,
  selector: SubtitleSelector,
  renderers: SubtitleRenderers,
  lowRam: Boolean = context.getSystemService(ActivityManager::class.java).isLowRamDevice,
): ExoPlayer.Builder {
  val load = DefaultLoadControl.Builder()
  if (lowRam) {
    load.setBufferDurationsMs(15_000, 30_000, 1_500, 3_000)
      .setTargetBufferBytes(48 * 1024 * 1024)
      .setPrioritizeTimeOverSizeThresholds(false)
  } else {
    load.setBufferDurationsMs(30_000, 60_000, 2_000, 4_000)
  }
  return ExoPlayer.Builder(context, renderers.setEnableDecoderFallback(true))
    .setTrackSelector(selector)
    .setMediaSourceFactory(DefaultMediaSourceFactory(data, LocalExtractorsFactory(context.contentResolver)))
    .setLoadControl(load.build())
}

internal fun digestHex(bytes: ByteArray): String =
  MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }

internal fun pairingCode(pin: String, token: String): String =
  digestHex("$pin:$token".toByteArray()).take(8).uppercase().chunked(4).joinToString(" ")
