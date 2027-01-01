package com.margelo.nitro.app.fluxvideo

import android.content.Context
import android.os.Looper
import androidx.media3.common.C
import androidx.media3.common.Player
import androidx.media3.common.TrackGroup
import androidx.media3.common.text.Cue
import androidx.media3.common.text.CueGroup
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.Renderer
import androidx.media3.exoplayer.text.TextOutput
import androidx.media3.exoplayer.text.TextRenderer
import androidx.media3.exoplayer.trackselection.DefaultTrackSelector
import androidx.media3.exoplayer.trackselection.ExoTrackSelection
import androidx.media3.ui.SubtitleView

// Both text renderers consume the same media period and playback clock. Media3 maps
// equally supported groups to the first renderer, so borrow its groups for the second.
@androidx.annotation.OptIn(androidx.media3.common.util.UnstableApi::class)
internal class SubtitleSelector(context: Context) : DefaultTrackSelector(context) {
  data class Track(val group: TrackGroup, val index: Int)
  private data class Choice(val automatic: Boolean = true, val primary: Track? = null, val secondary: Track? = null)
  @Volatile private var choice = Choice()
  @Volatile private var automaticPrimary: Track? = null
  // Player tracks report a group as selected when either text renderer uses it.
  val primary get() = choice.let { if (it.automatic) automaticPrimary else it.primary }
  val secondary get() = choice.secondary

  fun reset() {
    choice = Choice()
    automaticPrimary = null
    invalidate(null)
  }

  fun select(second: Boolean, track: Track?) {
    choice = if (second) choice.copy(secondary = track)
      else choice.copy(automatic = false, primary = track)
    invalidate(null)
  }

  override fun selectAllTracks(
    definitions: Array<ExoTrackSelection.Definition?>,
    info: MappedTrackInfo,
    supports: Array<Array<IntArray>>,
    mixed: IntArray,
    params: Parameters,
  ) {
    super.selectAllTracks(definitions, info, supports, mixed, params)
    val text = (0 until info.rendererCount).filter { info.getRendererType(it) == C.TRACK_TYPE_TEXT }
    if (text.size != 2) return
    val (first, second) = text
    val groups = info.getTrackGroups(first)
    fun definition(track: Track?): ExoTrackSelection.Definition? {
      if (track == null || groups.indexOf(track.group) == C.INDEX_UNSET) return null
      return ExoTrackSelection.Definition(track.group, track.index)
    }
    val current = choice
    automaticPrimary = definitions[first]?.let { Track(it.group, it.tracks[0]) }
    if (!current.automatic) definitions[first] = definition(current.primary)
    // Progressive sources cannot supply two sample streams for the same group.
    definitions[second] = definition(current.secondary)?.takeUnless { it.group == definitions[first]?.group }
  }
}

@androidx.annotation.OptIn(androidx.media3.common.util.UnstableApi::class)
internal class OffsetTextRenderer(
  private val delegate: Renderer,
  private val delayUs: () -> Long,
) : Renderer by delegate {
  private fun shift(positionUs: Long): Long {
    val offset = delayUs()
    return if (offset == 0L) positionUs else (positionUs - offset).coerceAtLeast(0L)
  }

  override fun render(positionUs: Long, elapsedRealtimeUs: Long) {
    delegate.render(shift(positionUs), elapsedRealtimeUs)
  }

  override fun resetPosition(positionUs: Long, sampleStreamIsResetToKeyFrame: Boolean) {
    delegate.resetPosition(shift(positionUs), sampleStreamIsResetToKeyFrame)
  }
}

@androidx.annotation.OptIn(androidx.media3.common.util.UnstableApi::class)
internal class SubtitleRenderers(context: Context) : DefaultRenderersFactory(context) {
  val secondary = SubtitleView(context)
  @Volatile var delayUs: Long = 0L
  private var cues = emptyList<Cue>()
  private var mirrored: List<Cue>? = null

  // If the same language track is selected twice, share its decoded cues.
  fun syncMirror(player: Player, selector: SubtitleSelector) {
    val copy = selector.secondary != null && selector.secondary == selector.primary
    mirrored = if (copy) player.currentCues.cues else null
    render()
  }

  var topPercent = 8.0
    set(value) {
      field = value.coerceIn(0.0, 90.0)
      render()
    }

  private fun render() {
    secondary.setCues((mirrored ?: cues).map {
      it.buildUpon().setLine((topPercent / 100).toFloat(), Cue.LINE_TYPE_FRACTION)
        .setLineAnchor(Cue.ANCHOR_TYPE_START).build()
    })
  }

  override fun buildTextRenderers(
    context: Context, output: TextOutput, outputLooper: Looper,
    extensionRendererMode: Int, out: ArrayList<Renderer>,
  ) {
    val start = out.size
    super.buildTextRenderers(context, output, outputLooper, extensionRendererMode, out)
    out.add(TextRenderer({ group: CueGroup ->
      cues = group.cues
      render()
    }, outputLooper))
    for (index in start until out.size) {
      out[index] = OffsetTextRenderer(out[index]) { delayUs }
    }
  }
}
