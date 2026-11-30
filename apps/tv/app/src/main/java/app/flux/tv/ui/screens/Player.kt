package app.flux.tv.ui.screens

import android.view.SurfaceView
import androidx.activity.compose.BackHandler
import androidx.annotation.OptIn
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.focusable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shadow
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onKeyEvent
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.TrackSelectionOverride
import androidx.media3.common.Tracks
import androidx.media3.common.VideoSize
import androidx.media3.common.text.CueGroup
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.okhttp.OkHttpDataSource
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.tv.material3.ClickableSurfaceDefaults
import androidx.tv.material3.Icon
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Surface
import androidx.tv.material3.Text
import app.flux.tv.Flux
import app.flux.tv.R
import app.flux.tv.core.Device
import app.flux.tv.core.Http
import app.flux.tv.server.PlayInfo
import app.flux.tv.server.Playback
import app.flux.tv.ui.Archivo
import app.flux.tv.ui.ErrorView
import app.flux.tv.ui.FluxColors
import app.flux.tv.ui.Loading
import java.text.DateFormat
import java.util.Date
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

@Composable
fun PlayerScreen(fileId: Int, onClose: () -> Unit, onPlay: (Int) -> Unit) {
    val session = Flux.session ?: return
    var attempt by remember { mutableIntStateOf(0) }
    val result by produceState<Result<PlayInfo>?>(null, fileId, attempt) {
        value = runCatching { Playback.load(session, fileId) }
    }
    BackHandler(onBack = onClose)
    val info = result
    when {
        info == null -> Loading()
        info.isFailure -> ErrorView(info.exceptionOrNull()?.message ?: "Could not start playback.", { attempt++ })
        else -> VideoPlayer(info.getOrThrow(), onClose, onPlay)
    }
}

private enum class Panel { AUDIO, SUBTITLES }

private data class TrackOption(val label: String, val group: Tracks.Group?, val index: Int, val selected: Boolean)

@OptIn(UnstableApi::class)
@Composable
private fun VideoPlayer(info: PlayInfo, onClose: () -> Unit, onPlay: (Int) -> Unit) {
    val context = LocalContext.current
    val session = Flux.session ?: return
    val scope = rememberCoroutineScope()

    val player = remember(info.fileId) {
        val load = if (Device.lowRam) {
            // ~30 s or 48 MB ahead, nothing behind: keeps 4K remuxes from exhausting 1 GB sticks.
            DefaultLoadControl.Builder()
                .setBufferDurationsMs(15_000, 30_000, 1_500, 3_000)
                .setTargetBufferBytes(48 * 1024 * 1024)
                .setPrioritizeTimeOverSizeThresholds(false)
                .build()
        } else {
            DefaultLoadControl.Builder().setBufferDurationsMs(30_000, 60_000, 2_000, 4_000).build()
        }
        val subtitles = info.subtitles.map { track ->
            MediaItem.SubtitleConfiguration.Builder(android.net.Uri.parse(track.url))
                .setId(track.id)
                .setMimeType(MimeTypes.TEXT_VTT)
                .setLanguage(track.language)
                .setLabel(track.label)
                .setSelectionFlags(if (track.isDefault) C.SELECTION_FLAG_DEFAULT else 0)
                .build()
        }
        ExoPlayer.Builder(context)
            .setRenderersFactory(DefaultRenderersFactory(context).setEnableDecoderFallback(true))
            .setMediaSourceFactory(DefaultMediaSourceFactory(OkHttpDataSource.Factory(Http.client)))
            .setLoadControl(load)
            .setSeekBackIncrementMs(10_000)
            .setSeekForwardIncrementMs(10_000)
            .setHandleAudioBecomingNoisy(true)
            .build()
            .apply {
                setMediaItem(
                    MediaItem.Builder().setUri(info.streamUrl).setSubtitleConfigurations(subtitles).build(),
                    (info.resumeSeconds * 1000).toLong(),
                )
                prepare()
                playWhenReady = true
            }
    }

    var playing by remember { mutableStateOf(true) }
    var buffering by remember { mutableStateOf(true) }
    var position by remember { mutableLongStateOf((info.resumeSeconds * 1000).toLong()) }
    var duration by remember { mutableLongStateOf(((info.duration ?: 0.0) * 1000).toLong()) }
    var videoAspect by remember { mutableFloatStateOf(16f / 9f) }
    var zoom by remember { mutableStateOf(false) }
    var cues by remember { mutableStateOf("") }
    var tracks by remember { mutableStateOf(Tracks.EMPTY) }
    var error by remember { mutableStateOf<String?>(null) }
    var stopped by remember { mutableStateOf(false) }
    var controls by remember { mutableStateOf(true) }
    var panel by remember { mutableStateOf<Panel?>(null) }
    var lastInput by remember { mutableLongStateOf(System.currentTimeMillis()) }
    var reportedPlayed by remember { mutableStateOf(false) }
    val playFocus = remember { FocusRequester() }
    val panelFocus = remember { FocusRequester() }
    val rootFocus = remember { FocusRequester() }

    fun report(paused: Boolean) {
        val itemId = info.itemId ?: return
        val pos = player.currentPosition / 1000.0
        val dur = player.duration.takeIf { it > 0 }?.div(1000.0)
        val played = dur != null && pos >= dur * 0.95
        if (played) reportedPlayed = true
        scope.launch(Dispatchers.IO) {
            runCatching { Playback.report(session, itemId, pos, dur, paused, played) }
                .onSuccess { stop -> if (stop) withContext(Dispatchers.Main) { player.pause(); stopped = true } }
        }
    }

    DisposableEffect(player) {
        val listener = object : Player.Listener {
            override fun onIsPlayingChanged(isPlaying: Boolean) {
                playing = isPlaying
                if (!isPlaying && player.playbackState == Player.STATE_READY) report(paused = true)
            }

            override fun onPlaybackStateChanged(state: Int) {
                buffering = state == Player.STATE_BUFFERING
                if (player.duration > 0) duration = player.duration
                if (state == Player.STATE_ENDED) {
                    report(paused = true)
                    info.nextFileId?.let(onPlay) ?: onClose()
                }
            }

            override fun onVideoSizeChanged(size: VideoSize) {
                if (size.width > 0 && size.height > 0) videoAspect = size.width * size.pixelWidthHeightRatio / size.height
            }

            override fun onCues(group: CueGroup) {
                cues = group.cues.joinToString("\n") { it.text?.toString().orEmpty() }.trim()
            }

            override fun onTracksChanged(value: Tracks) {
                tracks = value
            }

            override fun onPlayerError(failure: PlaybackException) {
                error = failure.localizedMessage ?: "This file could not be played on this TV."
            }
        }
        player.addListener(listener)
        onDispose {
            player.removeListener(listener)
            val itemId = info.itemId
            val pos = player.currentPosition / 1000.0
            val dur = player.duration.takeIf { it > 0 }?.div(1000.0)
            player.release()
            if (itemId != null) {
                CoroutineScope(Dispatchers.IO + NonCancellable).launch {
                    runCatching { Playback.report(session, itemId, pos, dur, true, dur != null && pos >= dur * 0.95) }
                }
            }
        }
    }

    // Clock for the seek bar and the 10 s progress heartbeat.
    LaunchedEffect(player) {
        var tick = 0
        while (true) {
            delay(if (controls) 500 else 1_000)
            position = player.currentPosition
            if (player.duration > 0) duration = player.duration
            tick += if (controls) 500 else 1_000
            if (tick >= 10_000 && player.isPlaying) {
                tick = 0
                report(paused = false)
            }
            if (controls && panel == null && player.isPlaying && System.currentTimeMillis() - lastInput > 5_000) controls = false
        }
    }

    // With controls hidden the root holds focus so D-pad keys still reach the player.
    LaunchedEffect(controls, panel) {
        if (panel == null) runCatching { (if (controls) playFocus else rootFocus).requestFocus() }
    }
    LaunchedEffect(panel) { if (panel != null) runCatching { panelFocus.requestFocus() } }

    BackHandler {
        when {
            panel != null -> panel = null
            controls && player.isPlaying -> controls = false
            else -> onClose()
        }
    }

    fun seekBy(ms: Long) {
        player.seekTo((player.currentPosition + ms).coerceIn(0, player.duration.coerceAtLeast(0)))
        position = player.currentPosition
    }

    Box(
        Modifier
            .fillMaxSize()
            .background(Color.Black)
            .onPreviewKeyEvent { event ->
                if (event.type != KeyEventType.KeyDown) return@onPreviewKeyEvent false
                lastInput = System.currentTimeMillis()
                when (event.key) {
                    Key.MediaPlayPause -> { if (player.isPlaying) player.pause() else player.play(); controls = true; true }
                    Key.MediaPlay -> { player.play(); true }
                    Key.MediaPause -> { player.pause(); controls = true; true }
                    Key.MediaFastForward -> { seekBy(30_000); controls = true; true }
                    Key.MediaRewind -> { seekBy(-10_000); controls = true; true }
                    Key.MediaNext -> { info.nextFileId?.let(onPlay); true }
                    Key.MediaPrevious -> { info.previousFileId?.let(onPlay); true }
                    else -> if (!controls && panel == null) {
                        when (event.key) {
                            Key.DirectionLeft -> seekBy(-10_000)
                            Key.DirectionRight -> seekBy(10_000)
                            Key.DirectionCenter, Key.Enter, Key.NumPadEnter -> if (player.isPlaying) player.pause() else player.play()
                            Key.Back -> return@onPreviewKeyEvent false
                            else -> Unit
                        }
                        controls = true
                        true
                    } else false
                }
            }
            .focusRequester(rootFocus)
            .focusable(),
    ) {
        BoxWithConstraints(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            val screenAspect = maxWidth / maxHeight
            val fitWidth = if (videoAspect > screenAspect) maxWidth else maxHeight * videoAspect
            val coverWidth = if (videoAspect > screenAspect) maxHeight * videoAspect else maxWidth
            val width = if (zoom) coverWidth else fitWidth
            AndroidView(
                factory = { SurfaceView(it).apply { keepScreenOn = true; player.setVideoSurfaceView(this) } },
                onRelease = { player.clearVideoSurfaceView(it) },
                modifier = Modifier.requiredSize(width, width / videoAspect),
            )
        }

        if (cues.isNotEmpty()) {
            Text(
                cues,
                style = TextStyle(
                    color = Color.White,
                    fontFamily = Archivo,
                    fontSize = 22.sp,
                    fontWeight = FontWeight.Medium,
                    textAlign = TextAlign.Center,
                    shadow = Shadow(Color.Black, blurRadius = 6f),
                ),
                modifier = Modifier
                    .align(Alignment.BottomCenter)
                    .padding(start = 60.dp, end = 60.dp, bottom = if (controls) 130.dp else 36.dp)
                    .background(Color(0x66000000), RoundedCornerShape(4.dp))
                    .padding(horizontal = 8.dp, vertical = 2.dp),
            )
        }

        if (buffering && error == null) Loading()

        if (error != null || stopped) {
            Box(Modifier.fillMaxSize().background(Color(0xCC000000))) {
                ErrorView(
                    if (stopped) "The server owner stopped this playback." else error!!,
                    onRetry = {
                        error = null
                        stopped = false
                        player.prepare()
                        player.play()
                    },
                )
            }
        } else if (controls) {
            Controls(
                info = info,
                playing = playing,
                position = position,
                duration = duration,
                playFocus = playFocus,
                onToggle = { if (player.isPlaying) player.pause() else player.play() },
                onSeek = ::seekBy,
                onPrevious = info.previousFileId?.let { { onPlay(it) } },
                onNext = info.nextFileId?.let { { onPlay(it) } },
                onAudio = { panel = Panel.AUDIO },
                onSubtitles = { panel = Panel.SUBTITLES },
                onZoom = { zoom = !zoom },
                onBack = onClose,
            )
        }

        panel?.let { current ->
            val options = if (current == Panel.AUDIO) audioOptions(tracks) else subtitleOptions(tracks, player)
            TrackPanel(
                title = if (current == Panel.AUDIO) "Audio" else "Subtitles",
                options = options,
                focus = panelFocus,
                onSelect = { option ->
                    val type = if (current == Panel.AUDIO) C.TRACK_TYPE_AUDIO else C.TRACK_TYPE_TEXT
                    val builder = player.trackSelectionParameters.buildUpon()
                    if (option.group == null) {
                        builder.setTrackTypeDisabled(type, true)
                    } else {
                        builder.setTrackTypeDisabled(type, false)
                            .setOverrideForType(TrackSelectionOverride(option.group.mediaTrackGroup, option.index))
                    }
                    player.trackSelectionParameters = builder.build()
                    panel = null
                },
            )
        }
    }
}

private fun audioOptions(tracks: Tracks): List<TrackOption> =
    tracks.groups.filter { it.type == C.TRACK_TYPE_AUDIO }.flatMap { group ->
        (0 until group.length).filter(group::isTrackSupported).map { i ->
            val format = group.getTrackFormat(i)
            val channels = when (format.channelCount) {
                1 -> "Mono"; 2 -> "Stereo"; 6 -> "5.1"; 8 -> "7.1"
                else -> if (format.channelCount > 0) "${format.channelCount}ch" else null
            }
            val label = listOfNotNull(
                format.label ?: format.language?.let { java.util.Locale.forLanguageTag(it).displayLanguage }?.ifEmpty { null },
                channels,
            ).joinToString(" · ").ifEmpty { "Track ${i + 1}" }
            TrackOption(label, group, i, group.isTrackSelected(i))
        }
    }

private fun subtitleOptions(tracks: Tracks, player: Player): List<TrackOption> {
    val text = tracks.groups.filter { it.type == C.TRACK_TYPE_TEXT }.flatMap { group ->
        (0 until group.length).mapNotNull { i ->
            val format = group.getTrackFormat(i)
            if (format.id?.contains("flux:") != true) return@mapNotNull null
            TrackOption(format.label ?: format.language ?: "Subtitles", group, i, group.isTrackSelected(i))
        }
    }
    val off = C.TRACK_TYPE_TEXT in player.trackSelectionParameters.disabledTrackTypes || text.none { it.selected }
    return listOf(TrackOption("Off", null, 0, off)) + text
}

@Composable
private fun Controls(
    info: PlayInfo,
    playing: Boolean,
    position: Long,
    duration: Long,
    playFocus: FocusRequester,
    onToggle: () -> Unit,
    onSeek: (Long) -> Unit,
    onPrevious: (() -> Unit)?,
    onNext: (() -> Unit)?,
    onAudio: () -> Unit,
    onSubtitles: () -> Unit,
    onZoom: () -> Unit,
    onBack: () -> Unit,
) {
    Box(Modifier.fillMaxSize()) {
        Box(Modifier.fillMaxWidth().height(110.dp).background(Brush.verticalGradient(listOf(Color(0xCC000000), Color.Transparent))))
        Box(
            Modifier.fillMaxWidth().height(170.dp).align(Alignment.BottomCenter)
                .background(Brush.verticalGradient(listOf(Color.Transparent, Color(0xE6000000)))),
        )
        Row(Modifier.padding(start = 20.dp, top = 18.dp), verticalAlignment = Alignment.CenterVertically) {
            ControlButton(R.drawable.ic_back, "Back", onBack)
            Spacer(Modifier.width(16.dp))
            Column {
                Text(info.title, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.SemiBold)
                info.subtitle?.let { Text(it, style = MaterialTheme.typography.bodyLarge, color = FluxColors.Muted) }
            }
        }
        Column(Modifier.align(Alignment.BottomCenter).padding(horizontal = 24.dp, vertical = 18.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(formatTime(position), style = MaterialTheme.typography.titleSmall)
                SeekBar(position, duration, info, onSeek, Modifier.weight(1f).padding(horizontal = 14.dp))
                Text("-" + formatTime((duration - position).coerceAtLeast(0)), style = MaterialTheme.typography.titleSmall)
            }
            Spacer(Modifier.height(10.dp))
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                ControlButton(R.drawable.ic_skip_previous, "Previous", onPrevious ?: {}, enabled = onPrevious != null)
                ControlButton(R.drawable.ic_replay, "Back 10 seconds", { onSeek(-10_000) })
                ControlButton(
                    if (playing) R.drawable.ic_pause else R.drawable.ic_play,
                    if (playing) "Pause" else "Play",
                    onToggle,
                    Modifier.focusRequester(playFocus),
                    large = true,
                )
                ControlButton(R.drawable.ic_replay, "Forward 10 seconds", { onSeek(10_000) }, mirrored = true)
                ControlButton(R.drawable.ic_skip_next, "Next", onNext ?: {}, enabled = onNext != null)
                if (duration > 0) {
                    val ends = System.currentTimeMillis() + (duration - position)
                    Text(
                        "Ends at ${DateFormat.getTimeInstance(DateFormat.SHORT).format(Date(ends))}",
                        style = MaterialTheme.typography.bodyLarge,
                        color = FluxColors.Muted,
                        modifier = Modifier.padding(start = 14.dp),
                    )
                }
                Spacer(Modifier.weight(1f))
                ControlButton(R.drawable.ic_tune, "Audio", onAudio)
                ControlButton(R.drawable.ic_subtitles, "Subtitles", onSubtitles)
                ControlButton(R.drawable.ic_aspect, "Zoom", onZoom)
            }
        }
    }
}

@Composable
private fun ControlButton(
    icon: Int,
    description: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    large: Boolean = false,
    mirrored: Boolean = false,
) {
    Surface(
        onClick = onClick,
        enabled = enabled,
        modifier = modifier.size(if (large) 52.dp else 44.dp),
        shape = ClickableSurfaceDefaults.shape(CircleShape),
        colors = ClickableSurfaceDefaults.colors(
            containerColor = Color.Transparent,
            contentColor = Color.White,
            focusedContainerColor = Color.White,
            focusedContentColor = Color.Black,
            disabledContainerColor = Color.Transparent,
            disabledContentColor = Color(0x55FFFFFF),
        ),
    ) {
        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            Icon(
                painterResource(icon),
                description,
                Modifier.size(if (large) 30.dp else 24.dp).graphicsLayer(scaleX = if (mirrored) -1f else 1f),
            )
        }
    }
}

/** Focusable timeline; left/right seek 10 s. Chapter boundaries split the track like the design. */
@Composable
private fun SeekBar(position: Long, duration: Long, info: PlayInfo, onSeek: (Long) -> Unit, modifier: Modifier) {
    var focused by remember { mutableStateOf(false) }
    val fraction = if (duration > 0) (position.toFloat() / duration).coerceIn(0f, 1f) else 0f
    val total = duration / 1000.0
    val bounds = remember(info.chapters, total) {
        if (total <= 0) emptyList()
        else info.chapters.map { (it.start / total).toFloat() }.filter { it > 0.005f && it < 0.995f }
    }
    BoxWithConstraints(
        modifier
            .height(24.dp)
            .onFocusChanged { focused = it.isFocused }
            .onKeyEvent { event ->
                if (event.type != KeyEventType.KeyDown) return@onKeyEvent false
                when (event.key) {
                    Key.DirectionLeft -> { onSeek(-10_000); true }
                    Key.DirectionRight -> { onSeek(10_000); true }
                    else -> false
                }
            }
            .focusable(),
        contentAlignment = Alignment.CenterStart,
    ) {
        val height = if (focused) 6.dp else 4.dp
        Box(Modifier.fillMaxWidth().height(height).clip(RoundedCornerShape(3.dp)).background(Color(0x55FFFFFF)))
        Box(Modifier.fillMaxWidth(fraction).height(height).clip(RoundedCornerShape(3.dp)).background(Color.White))
        bounds.forEach { start ->
            Box(Modifier.offset(x = maxWidth * start).width(3.dp).height(height).background(Color.Black))
        }
        if (focused) {
            val thumb = 14.dp
            Box(
                Modifier
                    .offset(x = maxWidth * fraction - thumb / 2)
                    .size(thumb)
                    .clip(CircleShape)
                    .background(Color.White)
                    .border(2.dp, Color.Black, CircleShape),
            )
        }
    }
}

@Composable
private fun TrackPanel(title: String, options: List<TrackOption>, focus: FocusRequester, onSelect: (TrackOption) -> Unit) {
    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.CenterEnd) {
        Column(
            Modifier.fillMaxHeight().width(300.dp).background(Color(0xF2141414)).padding(20.dp),
        ) {
            Text(title, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
            Spacer(Modifier.height(12.dp))
            val initial = options.indexOfFirst { it.selected }.coerceAtLeast(0)
            LazyColumn(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                items(options.size) { i ->
                    val option = options[i]
                    Surface(
                        onClick = { onSelect(option) },
                        modifier = Modifier.fillMaxWidth().then(if (i == initial) Modifier.focusRequester(focus) else Modifier),
                        shape = ClickableSurfaceDefaults.shape(RoundedCornerShape(8.dp)),
                        colors = ClickableSurfaceDefaults.colors(
                            containerColor = Color.Transparent,
                            contentColor = Color.White,
                            focusedContainerColor = Color.White,
                            focusedContentColor = Color.Black,
                        ),
                        scale = ClickableSurfaceDefaults.scale(focusedScale = 1f),
                    ) {
                        Row(Modifier.padding(horizontal = 12.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                            Box(Modifier.size(22.dp)) {
                                if (option.selected) Icon(painterResource(R.drawable.ic_check), null, Modifier.size(20.dp))
                            }
                            Spacer(Modifier.width(8.dp))
                            Text(option.label, style = MaterialTheme.typography.bodyLarge)
                        }
                    }
                }
            }
        }
    }
}

private fun formatTime(ms: Long): String {
    val total = (ms / 1000).coerceAtLeast(0)
    val h = total / 3600
    val m = (total % 3600) / 60
    val s = total % 60
    return if (h > 0) "%d:%02d:%02d".format(h, m, s) else "%d:%02d".format(m, s)
}
